"""Local Spanish dependency parsing. Returns word boundaries, never new words/audio."""
import hashlib
from bisect import bisect_left, bisect_right
import json
import re
import sys

IDENTITY = {"schemaVersion": 1, "method": "spacy-spanish-dependencies",
            "model": "es_core_news_sm", "modelVersion": "3.8.0"}


def boundaries(nlp, text, limit=39):
    words = list(re.finditer(r"\S+", text))
    starts = {word.start(): index for index, word in enumerate(words)}
    doc = nlp(text)

    def action(token):
        # Complements and relative clauses retain their governing context.
        # An adjective coordination without its own copula is not a new action.
        if token.dep_.split(":")[0] in ("aux", "cop", "xcomp", "ccomp", "acl"):
            return False
        if any(parent.dep_.split(":")[0] in ("acl", "ccomp", "xcomp") for parent in token.ancestors):
            return False
        return token.pos_ in ("VERB", "AUX") or any(child.dep_ == "cop" for child in token.children)

    actions = [token for token in doc if action(token)]
    required = {starts[sentence.start_char] for sentence in doc.sents
                if sentence.start_char in starts and sentence.start_char > 0}
    possible = set()
    for token in actions:
        relation = token.dep_.split(":")[0]
        if relation not in ("conj", "advcl", "parataxis"):
            continue
        subtree = list(token.subtree)
        content = [part for part in subtree if not part.is_punct]
        if not content:
            continue
        first = min(part.idx for part in content)
        if first in starts:
            possible.add(starts[first])
        # Initial "Cuando entra, ..." precedes its governing main action.
        if relation == "advcl" and first == token.sent.start_char:
            last = max(part.idx + len(part) for part in subtree)
            after = next((index for index, word in enumerate(words) if word.start() >= last), None)
            if after is not None:
                possible.add(after)
    selected = []
    for cut in sorted(possible - required):
        if cut <= 0 or cut >= len(words):
            continue
        left = max([0] + [index for index in required | set(selected) if index < cut])
        right = min([len(words)] + [index for index in required if index > cut])
        end = words[right].start() if right < len(words) else len(text)
        if (any(words[left].start() <= token.idx < words[cut].start() for token in actions)
                and any(words[cut].start() <= token.idx < end for token in actions)):
            selected.append(cut)
    cuts = sorted(required | set(selected))
    if limit is not None and len(cuts) > limit:
        raise ValueError("Divide la intervención en menos acciones para medir sus tiempos con claridad.")
    return cuts


def trailer_units(nlp, text):
    """Return dependency-derived original word spans, never generated text.

    The ordinary action parser is unchanged. A nominal trailer introduction
    can additionally contain coordinated topics/appositions without several
    finite verbs. Those dependency boundaries provide its visual ideas.
    """
    words = list(re.finditer(r"\S+", text))
    word_starts = [word.start() for word in words]
    word_ends = [word.end() for word in words]
    doc = nlp(text)
    cuts = boundaries(nlp, text, limit=None)
    nominal = [chunk for chunk in doc.noun_chunks
               if chunk.root.pos_ in ("NOUN", "PROPN")]
    base_bounds = [0] + cuts + [len(words)]
    for begin, end in zip(base_bounds, base_bounds[1:]):
        if end - begin < 18:
            continue
        possible = set()
        for token in doc:
            relation = token.dep_.split(":")[0]
            if not word_starts[begin] <= token.idx < word_ends[end - 1]:
                continue
            content = [part for part in token.subtree if not part.is_punct]
            if not content:
                continue
            first = min(part.idx for part in content)
            after_punctuation = text[:first].rstrip().endswith((",", ";", ":"))
            topic = (token.pos_ in ("NOUN", "PROPN")
                     and ((relation in ("conj", "appos")
                           and any(c.dep_ == "det" for c in token.children))
                          or (relation in ("nsubj", "csubj") and after_punctuation)))
            # A trailer may move to the subject of a relative clause or a
            # colon-introduced task; normal dialogue retains its old context.
            subject = any(c.dep_.split(":")[0] in ("nsubj", "csubj")
                          and c.pos_ in ("NOUN", "PROPN") for c in token.children)
            predicate = (token.pos_ in ("VERB", "AUX")
                         and relation in ("conj", "advcl", "parataxis", "acl", "ccomp", "xcomp")
                         and (relation in ("conj", "advcl", "parataxis") or subject or after_punctuation)
                         and any(part.pos_ in ("NOUN", "PROPN") for part in content))
            if topic or predicate:
                cut = bisect_right(word_starts, first) - 1
                if begin < cut < end:
                    possible.add(cut)
        last = begin
        for cut in sorted(possible):
            # Do not isolate conjunctions, pronouns or a short governing verb
            # from its complement. Boundaries still come only from grammar.
            if cut - last >= 6 and end - cut >= 3:
                cuts.append(cut)
                last = cut
    bounds = [0] + sorted(set(cuts)) + [len(words)]
    # Coalesce adjacent grammatical units to bound work; never split or drop
    # words to meet the budget, and never turn these bounds into audio times.
    while len(bounds) > 13:
        index = min(range(1, len(bounds) - 1),
                    key=lambda i: (bounds[i + 1] - bounds[i - 1], i))
        del bounds[index]

    def word_span(first, last, begin, end):
        left = bisect_right(word_starts, first) - 1
        right = bisect_left(word_ends, last) + 1
        if begin <= left < right <= end and right - left <= 24:
            return left, right
        return None

    def nominal_context(root, begin, end):
        # Preserve modifiers and prepositional relations of a noun, but do
        # not borrow another coordinated topic or an entire relative clause.
        selected = [root]
        pending = [root]
        while pending:
            token = pending.pop()
            for child in token.children:
                relation = child.dep_.split(":")[0]
                allowed = relation in ("det", "amod", "nummod", "compound", "flat",
                                       "fixed", "nmod", "obl", "case", "advmod")
                if token.pos_ == "ADJ" and relation == "obj":
                    allowed = True
                if (allowed and word_starts[begin] <= child.idx < word_ends[end - 1]
                        and child.pos_ not in ("VERB", "AUX")):
                    selected.append(child)
                    pending.append(child)
        return min(t.idx for t in selected), max(t.idx + len(t) for t in selected)

    result = []
    for index, (begin, end) in enumerate(zip(bounds, bounds[1:])):
        options = []

        def add(first, last):
            span = word_span(first, last, begin, end)
            if span and span not in options:
                options.append(span)

        for chunk in nominal:
            if not word_starts[begin] <= chunk.root.idx < word_ends[end - 1]:
                continue
            first, last = nominal_context(chunk.root, begin, end)
            # A projective noun context should not silently swallow a finite
            # predicate lying between its modifiers.
            if not any(t.pos_ in ("VERB", "AUX") for t in doc
                       if first <= t.idx < last):
                add(first, last)
            add(chunk.start_char, chunk.end_char)
        # Spanish noun_chunks can include a whole relative construction. Its
        # nested nouns still provide grammatical literal visual alternatives.
        for token in doc:
            if (token.pos_ not in ("NOUN", "PROPN")
                    or token.dep_.split(":")[0] in ("case", "fixed", "compound", "flat")
                    or not word_starts[begin] <= token.idx < word_ends[end - 1]):
                continue
            first, last = nominal_context(token, begin, end)
            if not any(t.pos_ in ("VERB", "AUX") for t in doc if first <= t.idx < last):
                add(first, last)
        if end - begin <= 24:
            whole = (begin, end)
            options = [span for span in options if span != whole][:31] + [whole]
        else:
            options = options[:32]
        if not options:
            raise ValueError("Divide esta idea del TRÁILER en frases más breves para identificar una imagen sin inventar palabras.")
        result.append({"startWord": begin, "endWord": end,
                       "candidates": [{"id": f"v{index + 1}-{n + 1}",
                                       "startWord": first, "endWord": last}
                                      for n, (first, last) in enumerate(options)]})
    return result


def main():
    import spacy
    import es_core_news_sm
    if spacy.__version__ != "3.8.7" or es_core_news_sm.__version__ != "3.8.0":
        raise ValueError("Repara el analizador gramatical desde Preparar sincronización de imágenes.")
    raw = sys.stdin.buffer.read(32769)
    if len(raw) > 32768:
        raise ValueError("La solicitud gramatical es demasiado grande.")
    request = json.loads(raw.decode("utf-8"))
    if not isinstance(request, dict) or request.get("mode") not in ("check", "segment", "trailer"):
        raise ValueError("Solicitud gramatical no válida.")
    nlp = spacy.load("es_core_news_sm", disable=["ner", "lemmatizer", "attribute_ruler"])
    if request["mode"] == "check":
        result = {**IDENTITY, "ready": True}
    else:
        text = request.get("text")
        if not isinstance(text, str) or not 1 <= len(text) <= 4000 or "\0" in text or not 1 <= len(text.split()) <= 512:
            raise ValueError("Divide la intervención en turnos más breves para analizar sus acciones.")
        result = {**IDENTITY, "textSha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
                  "wordCount": len(text.split())}
        if request["mode"] == "trailer":
            result["units"] = trailer_units(nlp, text)
        else:
            result["cuts"] = boundaries(nlp, text)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
