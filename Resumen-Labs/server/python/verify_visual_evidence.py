"""CPU NLI classification of independently observed facts, never image narration.

The FP32 model is intentional: INT8 variants lost basic Spanish/cross-language
accuracy in the real regression corpus. No torch, network or generated verdicts.
"""
import argparse
import hashlib
import json
import os
import sys

MODEL_SHA = "95743cad9148e16eac551a13ddccd5cef2bd1e3a56e325451a5e9212fea30cc9"
TOKENIZER_SHA = "d0091a328b3441d754e481db5a390d7f3b8dabc6016869fd13ba350d23ddc4cd"
IDENTITY = {"schemaVersion": 1, "method": "multilingual-minilm-nli-fp32", "policy": "raw-facts-topic-and-relation-witnesses", "modelSha256": MODEL_SHA}


def file_hash(file):
    with open(file, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        request = {"mode": "check", "modelDirectory": args.model_dir}
    else:
        raw = sys.stdin.buffer.read(65537)
        if len(raw) > 65536:
            raise ValueError("La comparación supera el tamaño permitido.")
        request = json.loads(raw.decode("utf-8"))
    if not isinstance(request, dict) or request.get("mode") not in ("check", "verify"):
        raise ValueError("Solicitud de comprobación no válida.")
    directory = request.get("modelDirectory")
    if not isinstance(directory, str) or not os.path.isabs(directory) or "\0" in directory:
        raise ValueError("Prepara la comprobación local desde Preparar sincronización de imágenes.")
    model = os.path.join(directory, "model.onnx")
    tokenizer_file = os.path.join(directory, "tokenizer.json")
    if file_hash(model) != MODEL_SHA or file_hash(tokenizer_file) != TOKENIZER_SHA:
        raise ValueError("Los archivos del comprobador no coinciden con sus huellas. Repara su preparación.")
    import numpy as np
    import onnxruntime as ort
    import tokenizers
    import spacy
    if ort.__version__ != "1.31.1" or tokenizers.__version__ != "0.21.4" or spacy.__version__ != "3.8.7":
        raise ValueError("Repara el entorno privado de comprobación.")
    tokenizer = tokenizers.Tokenizer.from_file(tokenizer_file)
    tokenizer.no_truncation()
    tokenizer.no_padding()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.log_severity_level = 3
    parser = spacy.load("es_core_news_sm", disable=["ner"])
    if parser.meta.get("version") != "3.8.0":
        raise ValueError("Repara el analizador privado de entidades.")
    def spatial_relations(text):
        doc = parser(text)
        if any(t.lower_ in {"no", "nunca", "jamás", "ni"} for t in doc):
            return []
        directions = {"sobre": "above", "encima": "above", "debajo": "below", "bajo": "below", "dentro": "inside", "fuera": "outside", "delante": "front", "detrás": "behind"}
        relations = []
        for token in doc:
            if token.lower_ not in directions or token.pos_ not in {"ADP", "ADV"}:
                continue
            left = [t for t in doc[:token.i] if t.pos_ in {"NOUN", "PROPN"}]
            right = [t for t in doc[token.i + 1:] if t.pos_ in {"NOUN", "PROPN"}]
            if left and right:
                relations.append((left[-1].lemma_.casefold(), right[0].lemma_.casefold(), directions[token.lower_]))
        return relations

    if request["mode"] == "check":
        session = ort.InferenceSession(model, sess_options=options, providers=["CPUExecutionProvider"])
        if {value.name for value in session.get_inputs()} != {"input_ids", "attention_mask"}:
            raise ValueError("El modelo de comprobación no tiene las entradas esperadas.")
        result = {**IDENTITY, "ready": True}
    else:
        observation, hypothesis = request.get("observation"), request.get("hypothesis")
        if (not isinstance(observation, dict) or set(observation) != {"description", "uncertainties"}
                or not isinstance(hypothesis, str) or not 1 <= len(hypothesis) <= 4000 or "\0" in hypothesis):
            raise ValueError("Falta la observación o la frase completa.")
        description, uncertainties = observation["description"], observation["uncertainties"]
        if (not isinstance(description, str) or not 1 <= len(description) <= 1800 or "\0" in description
                or not isinstance(uncertainties, list) or len(uncertainties) > 8
                or any(not isinstance(item, str) or not 1 <= len(item) <= 300 or "\0" in item for item in uncertainties)):
            raise ValueError("La observación no tiene hechos y límites válidos.")
        suffix = ("\nLimitaciones de la observación: " + json.dumps(uncertainties, ensure_ascii=False, separators=(",", ":"))) if uncertainties else ""
        premise = description + suffix
        opposites = {("above", "below"), ("inside", "outside"), ("front", "behind")}
        claims = spatial_relations(hypothesis)
        relation_conflict = any(a == x and b == y and (d, e) in opposites | {(v, u) for u, v in opposites}
                                for sentence in description.split(".") for a, b, d in spatial_relations(sentence)
                                for x, y, e in claims)
        encoded = tokenizer.encode(premise, hypothesis)
        result = {**IDENTITY, "premiseSha256": hashlib.sha256(premise.encode("utf-8")).hexdigest(),
                  "hypothesisSha256": hashlib.sha256(hypothesis.encode("utf-8")).hexdigest(),
                  "tokens": len(encoded.ids)}
        # The entire passage must fit. Never rescue a truncated context by
        # checking only its beginning or one favorable sentence.
        if len(encoded.ids) > 512:
            result["status"] = "too-long"
        else:
            nlp = spacy.blank("xx")
            nlp.add_pipe("sentencizer")
            sentences = []
            for sentence in nlp(description).sents:
                if not sentence.text.strip():
                    continue
                start = sentence.start_char + len(sentence.text) - len(sentence.text.lstrip())
                end = sentence.end_char - len(sentence.text) + len(sentence.text.rstrip())
                sentences.append({"text": description[start:end],
                                  "start": len(description[:start].encode("utf-16-le")) // 2,
                                  "end": len(description[:end].encode("utf-16-le")) // 2})
            if not sentences:
                raise ValueError("La observación no contiene afirmaciones.")
            if len(sentences) > 32:
                result.update(status="too-many-facts", sentenceCount=len(sentences))
            else:
                session = ort.InferenceSession(model, sess_options=options, providers=["CPUExecutionProvider"])
                claim_doc = parser(hypothesis)
                subjects = [t for t in claim_doc if t.dep_ in {"nsubj", "nsubj:pass", "csubj"}]
                heads = [t for t in subjects if t.pos_ in {"NOUN", "PROPN"}]
                if not subjects:
                    heads = [t for t in claim_doc if t.dep_ == "ROOT" and t.pos_ in {"NOUN", "PROPN"}]
                    if not heads:
                        heads = [t for t in claim_doc if t.dep_ == "obj" and t.pos_ in {"NOUN", "PROPN"}]
                heads = [n for t in heads for n in [t, *list(t.conjuncts)] if n.pos_ in {"NOUN", "PROPN"}]
                topics = list(dict.fromkeys(t.text for t in heads))
                if len(topics) > 24 or len(topics) * len(sentences) > 64 or any(len(t) > 80 for t in topics): topics = []
                result["topics"] = topics
                cache = {}
                def score(text, claim=hypothesis):
                    key = (text, claim)
                    if key in cache:
                        return cache[key]
                    pair = tokenizer.encode(text, claim)
                    if len(pair.ids) > 512:
                        return {"tokens": len(pair.ids)}
                    logits = session.run(None, {"input_ids": np.array([pair.ids], dtype=np.int64),
                                               "attention_mask": np.array([pair.attention_mask], dtype=np.int64)})[0]
                    if logits.shape != (1, 3) or not np.all(np.isfinite(logits)):
                        raise ValueError("El comprobador devolvió puntuaciones no válidas.")
                    probabilities = np.exp(logits[0] - logits[0].max())
                    probabilities /= probabilities.sum()
                    cache[key] = {"tokens": len(pair.ids), "entailment": float(probabilities[0]),
                                   "neutral": float(probabilities[1]), "contradiction": float(probabilities[2])}
                    return cache[key]
                def measured(text, claim=hypothesis):
                    raw, qualified = score(text, claim), score(text + suffix, claim)
                    if max(raw["tokens"], qualified["tokens"]) > 512:
                        return {"tokens": max(raw["tokens"], qualified["tokens"])}
                    return {**qualified, "raw": {key: raw[key] for key in ("entailment", "neutral", "contradiction")}}
                full = measured(description)
                # Every sentence is checked with the FULL hypothesis and ALL
                # observation limits. No top-k selection or missing facts.
                witnesses = [{**sentence, **measured(sentence["text"]), "denial": any(t.lower_ in {"no", "not", "never", "without", "n't", "n’t", "nunca", "jamás", "sin", "ningún", "ninguna", "ninguno", "nada", "nadie", "tampoco", "ni"} or t.morph.get("Polarity") == ["Neg"] for t in parser(sentence["text"] + suffix)), "topics": [measured(sentence["text"], topic) for topic in topics]} for sentence in sentences] if len(sentences) > 1 else []
                oversized = [item["tokens"] for item in [full, *witnesses, *(t for w in witnesses for t in w["topics"])] if item["tokens"] > 512]
                if oversized:
                    result.update(status="too-long", tokens=max(oversized))
                else:
                    result.update(status="scored", relationConflict=relation_conflict, sentenceCount=len(sentences), witnesses=witnesses, **full)
    print(json.dumps(result, ensure_ascii=True, allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
