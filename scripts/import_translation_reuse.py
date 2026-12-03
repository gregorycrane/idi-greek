#!/usr/bin/env python3
"""Convert Passim translation matches into CTS-addressable, per-book JSON.

The Passim TSV stores character offsets into one query document per book and
repeats the exact query substring in every row.  Overlapping rows therefore
allow the query documents to be reconstructed exactly.  We align those
documents once to the lineated CTS translation and attach a CTS range to each
reuse record.
"""

from __future__ import annotations

import argparse
import csv
import difflib
import gzip
import hashlib
import json
import re
import shutil
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple
from xml.etree import ElementTree as ET


TEI = "{http://www.tei-c.org/ns/1.0}"
WORD_RE = re.compile(r"[^\W_]+(?:['’][^\W_]+)*", re.UNICODE)
TRANSLATION_EDITION_HEURISTICS = {
    "fullMinimumBooks": 12,
    "fullMinimumSourceCoverage": 0.6,
    "partialMinimumBookCoverage": 0.6,
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def normalized_token(value: str) -> str:
    value = (
        value.replace("œ", "oe")
        .replace("Œ", "OE")
        .replace("æ", "ae")
        .replace("Æ", "AE")
        .replace("ſ", "s")
    )
    value = unicodedata.normalize("NFKD", value)
    return value.encode("ascii", "ignore").decode("ascii").lower().replace("'", "").replace("’", "")


def tokenize(value: str) -> List[Tuple[str, int, int]]:
    tokens = []
    for match in WORD_RE.finditer(value):
        token = normalized_token(match.group())
        if token:
            tokens.append((token, match.start(), match.end()))
    return tokens


def text_without_notes(element: ET.Element) -> str:
    parts: List[str] = []

    def visit(node: ET.Element) -> None:
        if node.text:
            parts.append(node.text)
        for child in node:
            if child.tag != f"{TEI}note":
                visit(child)
            if child.tail:
                parts.append(child.tail)

    visit(element)
    return "".join(parts)


def read_rows(path: Path) -> Tuple[List[str], Dict[str, List[dict]]]:
    opener = gzip.open if path.suffix == ".gz" else open
    grouped: Dict[str, List[dict]] = defaultdict(list)
    with opener(path, "rt", encoding="utf-8", newline="") as source:
        reader = csv.DictReader(source, delimiter="\t")
        fields = reader.fieldnames or []
        required = {
            "matches", "id", "id2", "title_src2", "author_src2",
            "date1_src2", "language_gen2", "pages", "begin2", "end2",
            "begin", "end", "query_passage", "book_passage",
        }
        missing = sorted(required.difference(fields))
        if missing:
            raise ValueError(f"TSV is missing required columns: {', '.join(missing)}")
        for row_number, row in enumerate(reader, start=1):
            row["_row"] = row_number
            grouped[row["id"]].append(row)
    return fields, grouped


def reconstruct_query(rows: Iterable[dict]) -> Tuple[str, int, int]:
    rows = list(rows)
    length = max(int(row["end"]) for row in rows)
    characters: List[Optional[str]] = [None] * length
    conflicts = 0
    length_mismatches = 0
    for row in rows:
        begin, end = int(row["begin"]), int(row["end"])
        passage = row["query_passage"]
        if len(passage) != end - begin:
            length_mismatches += 1
            continue
        for offset, character in enumerate(passage, start=begin):
            existing = characters[offset]
            if existing is not None and existing != character:
                conflicts += 1
            elif existing is None:
                characters[offset] = character
    gaps = sum(character is None for character in characters)
    if gaps:
        raise ValueError(f"Cannot reconstruct query: {gaps} character positions are uncovered")
    if conflicts:
        raise ValueError(f"Cannot reconstruct query: {conflicts} overlapping characters conflict")
    return "".join(character or "" for character in characters), length_mismatches, conflicts


def merged_span_length(spans: Iterable[Tuple[int, int]]) -> int:
    merged: List[List[int]] = []
    for start, stop in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], stop)
        else:
            merged.append([start, stop])
    return sum(stop - start for start, stop in merged)


def classify_translation_editions(
    grouped: Dict[str, List[dict]],
    query_lengths: Dict[str, int],
) -> Dict[str, dict]:
    """Classify target volumes from their aggregate coverage of the translation.

    Passim may split a reproduced book into many rows, so row-level coverage is
    not a reliable edition test. This combines all source spans for each
    HathiTrust volume before applying explicit, published thresholds.
    """
    target_spans: Dict[str, Dict[str, List[Tuple[int, int]]]] = defaultdict(lambda: defaultdict(list))
    for query_id, rows in grouped.items():
        for row in rows:
            target_spans[row["id2"]][query_id].append((int(row["begin"]), int(row["end"])))

    classifications: Dict[str, dict] = {}
    for target_id, spans_by_query in target_spans.items():
        covered_by_query = {
            query_id: merged_span_length(spans)
            for query_id, spans in spans_by_query.items()
        }
        matched_books = len(covered_by_query)
        covered_characters = sum(covered_by_query.values())
        available_characters = sum(query_lengths[query_id] for query_id in covered_by_query)
        weighted_coverage = covered_characters / max(1, available_characters)
        maximum_book_coverage = max(
            covered_by_query[query_id] / max(1, query_lengths[query_id])
            for query_id in covered_by_query
        )
        kind = None
        reason = None
        if (
            matched_books >= TRANSLATION_EDITION_HEURISTICS["fullMinimumBooks"]
            and weighted_coverage >= TRANSLATION_EDITION_HEURISTICS["fullMinimumSourceCoverage"]
        ):
            kind = "full"
            reason = f"{matched_books} books with {weighted_coverage:.1%} aggregate source coverage"
        elif maximum_book_coverage >= TRANSLATION_EDITION_HEURISTICS["partialMinimumBookCoverage"]:
            kind = "partial"
            reason = f"at least one book has {maximum_book_coverage:.1%} source coverage"
        classifications[target_id] = {
            "candidate": kind is not None,
            "kind": kind,
            "reason": reason,
            "matchedBooks": matched_books,
            "sourceCoverage": round(weighted_coverage, 6),
            "maximumBookCoverage": round(maximum_book_coverage, 6),
        }
    return classifications


def translation_urn(tree: ET.ElementTree) -> str:
    for element in tree.iter(f"{TEI}div"):
        if element.get("type") == "translation" and element.get("n"):
            return element.get("n", "")
    raise ValueError("The TEI file has no div[@type='translation'][@n] CTS URN")


def tei_books(tree: ET.ElementTree) -> Dict[int, List[Tuple[str, str]]]:
    books: Dict[int, List[Tuple[str, str]]] = {}
    for division in tree.iter(f"{TEI}div"):
        if division.get("subtype") != "book" or not division.get("n", "").isdigit():
            continue
        book = int(division.get("n", "0"))
        lines = []
        for line in division.iter(f"{TEI}l"):
            if line.get("n"):
                lines.append((line.get("n", ""), text_without_notes(line)))
        books[book] = lines
    return books


def align_query_to_lines(
    query: str,
    lines: List[Tuple[str, str]],
) -> Tuple[List[Tuple[str, int, int]], Dict[int, str], List[dict], dict]:
    query_tokens = tokenize(query)
    line_tokens: List[Tuple[str, str, int, int]] = []
    for line_number, line_text in lines:
        line_tokens.extend(
            (token, line_number, begin, end)
            for token, begin, end in tokenize(line_text)
        )
    matcher = difflib.SequenceMatcher(
        None,
        [token for token, _, _ in query_tokens],
        [token for token, _, _, _ in line_tokens],
        autojunk=False,
    )
    token_lines: Dict[int, str] = {}
    line_query_spans: Dict[int, Tuple[int, int]] = {}
    for query_start, line_start, size in matcher.get_matching_blocks():
        for index in range(size):
            query_index = query_start + index
            line_index = line_start + index
            token_lines[query_index] = line_tokens[line_index][1]
            _, query_begin, query_end = query_tokens[query_index]
            line_query_spans[line_index] = (query_begin, query_end)
    line_token_index = 0
    translation_lines = []
    for line_number, line_text in lines:
        display_tokens = []
        for _, begin, end in tokenize(line_text):
            query_span = line_query_spans.get(line_token_index)
            display_tokens.append({
                "start": begin,
                "end": end,
                "queryStart": query_span[0] if query_span else None,
                "queryEnd": query_span[1] if query_span else None,
            })
            line_token_index += 1
        translation_lines.append({
            "id": line_number,
            "text": line_text,
            "tokens": display_tokens,
        })
    stats = {
        "queryTokens": len(query_tokens),
        "ctsTokens": len(line_tokens),
        "alignedQueryTokens": len(token_lines),
        "alignedQueryTokenRatio": round(len(token_lines) / max(1, len(query_tokens)), 6),
    }
    return query_tokens, token_lines, translation_lines, stats


def cts_for_span(
    urn: str,
    book: int,
    begin: int,
    end: int,
    query_tokens: List[Tuple[str, int, int]],
    token_lines: Dict[int, str],
) -> Tuple[Optional[dict], int]:
    lines = [
        token_lines[index]
        for index, (_, token_begin, token_end) in enumerate(query_tokens)
        if index in token_lines and token_begin < end and token_end > begin
    ]
    if not lines:
        return None, 0
    start_line, end_line = lines[0], lines[-1]
    passage = f"{book}.{start_line}"
    if end_line != start_line:
        passage += f"-{book}.{end_line}"
    return {
        "urn": f"{urn}:{passage}",
        "book": str(book),
        "startLine": start_line,
        "endLine": end_line,
    }, len(lines)


def hathi_url(identifier: str) -> str:
    return f"https://babel.hathitrust.org/cgi/pt?id=hvd.{identifier.lower()}"


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def copy_raw(matches: Path, xml: Path, raw_root: Path) -> None:
    raw_root.mkdir(parents=True, exist_ok=True)
    target_tsv = raw_root / "matches_popefull.tsv.gz"
    if matches.suffix == ".gz":
        shutil.copy2(matches, target_tsv)
    else:
        with matches.open("rb") as source, target_tsv.open("wb") as destination:
            with gzip.GzipFile(filename="", mode="wb", fileobj=destination, mtime=0) as compressed:
                shutil.copyfileobj(source, compressed)
    shutil.copy2(xml, raw_root / xml.name)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matches", type=Path, required=True, help="Passim TSV or TSV.GZ")
    parser.add_argument("--xml", type=Path, required=True, help="Lineated CTS TEI translation")
    parser.add_argument("--source-root", type=Path, required=True, help="Repository directory for raw inputs")
    parser.add_argument("--public-root", type=Path, required=True, help="GitHub Pages directory for derived JSON")
    parser.add_argument("--copy-raw", action="store_true", help="Copy XML and a gzip-compressed TSV into source-root/raw")
    args = parser.parse_args()

    fields, grouped = read_rows(args.matches)
    query_lengths = {
        query_id: max(int(row["end"]) for row in rows)
        for query_id, rows in grouped.items()
    }
    edition_classifications = classify_translation_editions(grouped, query_lengths)
    tree = ET.parse(args.xml)
    urn = translation_urn(tree)
    books = tei_books(tree)
    language_counts: Counter[str] = Counter()
    target_ids = set()
    quotation_target_ids = set()
    total_aligned_tokens = total_query_tokens = 0
    mapped_records = 0
    edition_candidate_records = 0
    edition_target_ids = set()
    full_edition_target_ids = set()
    partial_edition_target_ids = set()
    length_mismatches = 0
    book_summaries = []

    for query_id in sorted(grouped):
        match = re.search(r"(\d+)$", query_id)
        if not match:
            raise ValueError(f"Query id does not end in a book number: {query_id}")
        book = int(match.group(1))
        if book not in books:
            raise ValueError(f"No CTS book {book} for query {query_id}")
        rows = grouped[query_id]
        query, bad_lengths, _ = reconstruct_query(rows)
        length_mismatches += bad_lengths
        query_tokens, token_lines, translation_lines, alignment = align_query_to_lines(query, books[book])
        total_query_tokens += alignment["queryTokens"]
        total_aligned_tokens += alignment["alignedQueryTokens"]
        records = []
        quotation_line_counts: Counter[int] = Counter()
        for row in rows:
            begin, end = int(row["begin"]), int(row["end"])
            query_passage_length_mismatch = len(row["query_passage"]) != end - begin
            cts, aligned_tokens = cts_for_span(urn, book, begin, end, query_tokens, token_lines)
            if cts:
                mapped_records += 1
            coverage = (end - begin) / max(1, len(query))
            edition = edition_classifications[row["id2"]]
            edition_candidate = edition["candidate"]
            edition_candidate_records += int(edition_candidate)
            if edition_candidate:
                edition_target_ids.add(row["id2"])
                (full_edition_target_ids if edition["kind"] == "full" else partial_edition_target_ids).add(row["id2"])
            else:
                quotation_target_ids.add(row["id2"])
            language = row["language_gen2"] or "und"
            language_counts[language] += 1
            target_ids.add(row["id2"])
            if cts and not edition_candidate and cts["startLine"].isdigit() and cts["endLine"].isdigit():
                for line_number in range(int(cts["startLine"]), int(cts["endLine"]) + 1):
                    quotation_line_counts[line_number] += 1
            records.append({
                "id": f"pope-odyssey-{int(row['_row']):06d}",
                "passimMatches": int(row["matches"]),
                "source": {
                    "begin": begin,
                    "end": end,
                    "coverage": round(coverage, 6),
                    "cts": cts,
                    "alignedTokens": aligned_tokens,
                },
                "target": {
                    "hathiTrustId": row["id2"],
                    "hathiTrustUrl": hathi_url(row["id2"]),
                    "title": row["title_src2"] or None,
                    "author": row["author_src2"] or None,
                    "date": row["date1_src2"] or None,
                    "language": language,
                    "pages": row["pages"] or None,
                    "begin": int(row["begin2"]),
                    "end": int(row["end2"]),
                    "text": row["book_passage"],
                },
                "flags": {
                    "translationEditionCandidate": edition_candidate,
                    "translationEditionKind": edition["kind"],
                    "translationEditionReason": edition["reason"],
                    "targetMatchedBooks": edition["matchedBooks"],
                    "targetSourceCoverage": edition["sourceCoverage"],
                    "targetMaximumBookCoverage": edition["maximumBookCoverage"],
                    "wholeBookReuseCandidate": edition_candidate,
                    "queryPassageLengthMismatch": query_passage_length_mismatch,
                },
            })
        payload = {
            "schemaVersion": 1,
            "dataset": "pope-odyssey-translation-reuse",
            "translationUrn": urn,
            "queryId": query_id,
            "book": str(book),
            "queryText": query,
            "translationLines": translation_lines,
            "alignment": alignment,
            "matches": records,
        }
        filename = f"{book:02d}.json"
        write_json(args.public_root / "books" / filename, payload)
        book_summaries.append({
            "book": str(book),
            "queryId": query_id,
            "file": f"books/{filename}",
            "queryCharacters": len(query),
            "matchRecords": len(records),
            "ctsMappedRecords": sum(record["source"]["cts"] is not None for record in records),
            "quotationLineCounts": [
                quotation_line_counts.get(line_number, 0)
                for line_number in range(1, max(quotation_line_counts.keys(), default=0) + 1)
            ],
            **alignment,
        })

    manifest = {
        "schemaVersion": 1,
        "id": "pope-odyssey-translation-reuse",
        "workUrn": "urn:cts:greekLit:tlg0012.tlg002",
        "translationUrn": urn,
        "title": "Pope's Odyssey",
        "translator": "Alexander Pope, with William Broome and Elijah Fenton",
        "language": "eng",
        "edition": "J. S. Watson (1858)",
        "recordCount": sum(len(rows) for rows in grouped.values()),
        "ctsMappedRecordCount": mapped_records,
        "ctsMappedRecordRatio": round(mapped_records / max(1, sum(len(rows) for rows in grouped.values())), 6),
        "uniqueQuotingBooks": len(target_ids),
        "quotationRecordCount": sum(len(rows) for rows in grouped.values()) - edition_candidate_records,
        "quotationSourceCount": len(quotation_target_ids),
        "quotingLanguageCounts": dict(sorted(language_counts.items(), key=lambda item: (-item[1], item[0]))),
        "queryTokenAlignmentRatio": round(total_aligned_tokens / max(1, total_query_tokens), 6),
        "translationEditionRecordCount": edition_candidate_records,
        "translationEditionVolumeCount": len(edition_target_ids),
        "fullTranslationEditionVolumeCount": len(full_edition_target_ids),
        "partialTranslationEditionVolumeCount": len(partial_edition_target_ids),
        "translationEditionHeuristics": TRANSLATION_EDITION_HEURISTICS,
        "translationEditionRule": (
            "Classify each target volume after merging all of its Passim source spans: "
            "full when it covers >=12 books and >=60% of their combined source text; "
            "partial when any one book has >=60% source coverage"
        ),
        "wholeBookReuseCandidateCount": edition_candidate_records,
        "wholeBookReuseCandidateRule": "Deprecated alias of translationEditionRule",
        "input": {
            "tsv": args.matches.name,
            "tsvSha256": sha256(args.matches),
            "xml": args.xml.name,
            "xmlSha256": sha256(args.xml),
            "tsvColumns": fields,
            "lengthMismatchRows": length_mismatches,
        },
        "books": book_summaries,
    }
    write_json(args.public_root / "manifest.json", manifest)
    if args.copy_raw:
        copy_raw(args.matches, args.xml, args.source_root / "raw")
    print(json.dumps({
        "records": manifest["recordCount"],
        "ctsMapped": manifest["ctsMappedRecordCount"],
        "ctsMappedRatio": manifest["ctsMappedRecordRatio"],
        "uniqueQuotingBooks": manifest["uniqueQuotingBooks"],
        "queryTokenAlignmentRatio": manifest["queryTokenAlignmentRatio"],
        "publicRoot": str(args.public_root),
    }, indent=2))


if __name__ == "__main__":
    main()
