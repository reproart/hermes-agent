from plugins.semantic_search import hybrid
from plugins.semantic_search.chunker import CHUNK_MAX, chunk_document, split_sections


def test_sections_carry_heading_paths_and_skip_headings_in_code_fences():
    md = "# A\nintro\n## B\nbody\n```\n# not a heading\n```\n## C\nmore\n"
    sections = dict((path, body) for path, body in split_sections(md))
    assert set(sections) == {"A", "A › B", "A › C"}
    assert "# not a heading" in sections["A › B"]


def test_long_sections_split_into_bounded_overlapping_pieces():
    md = "# Doc\n" + "\n\n".join(f"Paragraph {i}. " + "word " * 120 for i in range(8))
    chunks = chunk_document(md, "doc.md")
    assert len(chunks) > 2
    assert all(len(c.text) <= CHUNK_MAX for c in chunks)
    assert all(c.embed_text.startswith("doc.md › Doc") for c in chunks)
    assert {c.section_index for c in chunks} == {0}
    # nothing is lost
    joined = " ".join(c.text for c in chunks)
    assert all(f"Paragraph {i}." in joined for i in range(8))


def test_empty_document_has_no_chunks():
    assert chunk_document("", "x.md") == []
    assert chunk_document("# Only a heading\n", "x.md") == []


def test_bm25_ranks_docs_with_rare_words_and_matches_word_forms():
    bm = hybrid.Bm25(["заметки про борщ", "про машину и масло", "заметка про космос"])
    ranked = [doc for doc, _ in bm.search("заметок")]
    assert set(ranked) == {0, 2}  # "заметки"/"заметка" share a stem with "заметок"
    assert bm.search("борщ")[0][0] == 0


def _candidates(*rows):
    return [hybrid.Candidate(doc=d, score=1.0 - i * 0.1, relevance=rel, lexical_rank=lr, covers=cv)
            for i, (d, rel, lr, cv) in enumerate(rows)]


def test_gate_keeps_by_meaning_or_by_exact_words_but_not_weak_noise():
    cands = _candidates(
        (0, 0.60, -1, False),  # meaning
        (1, 0.10, 0, True),    # words: low cosine, but lexically top and covers every query word
        (2, 0.10, 0, False),   # one shared word only: rejected
        (3, 0.10, 30, True),   # covers but BM25 rank too deep: rejected
        (4, None, -1, False),
    )
    hits = hybrid.gate(cands, 0.35, 6)
    assert [(h.doc, h.matched_by) for h in hits] == [(0, "meaning"), (1, "words")]


def test_gate_respects_top_k_and_unrelated_queries_return_nothing():
    assert len(hybrid.gate(_candidates(*[(i, 0.9, -1, False) for i in range(10)]), 0.35, 3)) == 3
    assert hybrid.gate(_candidates((0, 0.2, -1, False), (1, 0.1, -1, False)), 0.35, 6) == []
