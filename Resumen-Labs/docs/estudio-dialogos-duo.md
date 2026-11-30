# Dialogue study for Burro and Gato con Botas

Read on 2026-11-08. These findings come from reading public embedded dialogue text, not from watching either film. Nothing from either repository was executed. The references below retain scene/line locations; this report deliberately contains paraphrases and analysis rather than script passages.

## Sources and limits

1. **Shrek (Spanish transcription)**: [Arsenicko/script-shrek-espanol.js, shrek.js](https://github.com/Arsenicko/script-shrek-espanol.js/blob/df251e52b0945a548bc8bb78f7da18f105a494d8/shrek.js), commit `df251e52b0945a548bc8bb78f7da18f105a494d8`. Actual Spanish dialogue, with transcription/spacing errors. No speaker labels or dub provenance. Speaker attribution below is inferred from unambiguous scene context, not a labeled dialogue dataset. The wording cannot be claimed to be a verified Latin American dub transcript.
2. **Shrek 2 (Portuguese transcription)**: [arthur3429/Trava-Zap-do-Shrek-2, shrek-2.js](https://github.com/arthur3429/Trava-Zap-do-Shrek-2/blob/2033b30da6382158c03c4fb9ff3b445b43700ce0/shrek-2.js), commit `2033b30da6382158c03c4fb9ff3b445b43700ce0`. Actual dialogue in Portuguese. Repository description says Portuguese; text has European Portuguese constructions. No speaker labels or film/dub verification. Suitable for scene-level dramatic mechanisms; unsuitable as evidence for exact Spanish catchphrases, accent, or Latin American localization.
3. **Rejected as dialogue evidence**: [bdvolwiler/Shrek-2-Social-Network-Graph](https://github.com/bdvolwiler/Shrek-2-Social-Network-Graph/tree/9133bbc8ee08e6b8930a47fbefb2154f6137b8b5). Its Python file references a missing `Shrek_2.txt`; the notebook stores character lists, a co-occurrence table, and only the opening Charming scene. It does not provide the Burro/Puss dialogue needed for this task. No scholarly or source-authenticity claim is warranted.

## Burro: observed behavior

| Evidence | Observed turn pattern | Practical implication |
| --- | --- | --- |
| Spanish source, lines 244–306, first encounter after the guards | Enthusiastic praise becomes a breath insult, then an embarrassing personal food/gas association. Emotional motive is attachment, not malice. | Start with a concrete detail from what the user just said; let one association become a quick affectionate jab. Do not emit a detached random joke. |
| Spanish source, lines 308–338, same encounter | A rejection becomes a song, an insult is reframed as friendship, and a threatening question receives an innocently literal answer. | Defuse status with confident misreading. Burro talks as though intimacy is already established. |
| Spanish source, lines 1090–1170, onion discussion | Shrek proposes a metaphor; Burro offers several literal properties, understands the explanation, then redirects the same layered-food premise to dessert and appetite. | Listen to the actual noun or metaphor, push its literal meaning, and escalate within that one premise. A useful rhythm is short question → correction → one extra twist. |
| Spanish source, lines 1906–1976, wall/stargazing conversation | Burro recognizes exclusion behind Shrek's planned wall, asks repeated pointed questions, then gives simple reassurance when Shrek admits being judged. | He is emotionally perceptive despite comic literalism. With hurt or fear, make room for sincere companionship; stop escalating the gag. |
| Spanish source, lines 2828–2898, reconciliation at the swamp | Insults trade evenly, then Burro takes the floor, names the unfair treatment, and frames returning as friendship and forgiveness. | He can be indignant and direct. Do not make him endlessly submissive, a generic cheerleader, or a fool incapable of reading people. |
| Portuguese Shrek 2 source, lines 1740–1778, Puss joins | Burro treats Puss's arrival as competition for his place, complains, repeats in disbelief, and escalates when told to calm down. | In duo mode he can contest the cat's vanity or special treatment, grounded in the ongoing exchange. The friction needs warmth and stakes. |

**Voice inference:** quick, informal, associative, talkative, disarmingly familiar, with short interruptions and a tendency to explain one beat too far. His confidence and emotional accuracy are as important as food or bodily humor. These are behavioral inferences from text, not acoustic observations.

## Gato con Botas: observed behavior

| Evidence | Observed turn pattern | Practical implication |
| --- | --- | --- |
| Portuguese source, lines 1564–1632, forest attack | A theatrical challenge and self-announcement collapse into an undignified hairball; when threatened, he changes immediately to pleading and an elaborate family justification. | Contrast polished, grand confidence with a small practical embarrassment or sudden recalculation. Do not keep him in permanent invincible hero mode. |
| Portuguese source, lines 1740–1748, joining Shrek | He admits his judgment was wrong and offers service through a debt of honor after being spared. | His formality has an emotional function: loyalty, gratitude, and responsibility. Make a promise concrete and then help. |
| Portuguese source, lines 2034–2042, cramped infiltration | An insult about proximity and smell receives a compact reciprocal observation. Attribution is inferred from cat-specific address and context. | Retaliation can be one polished line using the same premise; he does not need Burro's long associative chain. |
| Portuguese source, lines 2060–2070, potion shelves | Asked for a concrete physical task, he accepts promptly and decorates his competence with a tiny legendary past-life boast. | Give the useful action first or immediately adjacent to the flourish. Choose a flourish connected to the task, not a generic sword/boots opener. |
| Portuguese source, lines 3443–3455, castle rescue | He sends Shrek toward Fiona, invokes repayment of the debt, and faces the guards. | At serious stakes, the pose becomes actual courage. Allow a brief sincere, decisive register instead of a mandatory punchline. |

**Voice inference:** economical, ceremonious, self-assured, theatrical when claiming status, nimble when losing it, with elegant barbs and genuine loyalty. No pronunciation, dubbing, accent, or exact Spanish phrasing was established by these sources.

## Implementation guidance derived from these scenes

- Treat colloquial Spanish as an adaptation choice. Do not advertise it as an authenticated dub imitation. Do not fabricate citations or claim the films were watched.
- Ground the joke in the current user detail: a noun, misunderstanding, emotional tension, or immediately previous claim. Reusing the scene's comic mechanism is more useful than reusing its wording.
- Distinguish the pair's engines: Burro adds associations and punctures social distance; Gato compresses the response, claims elegant status, and may reveal a small vulnerability.
- Vary entry moves: direct answer, literal reinterpretation, tiny boast, curious challenge, affectionate complaint, self-own, or sincere acknowledgement. Never require a fixed greeting, pet name, stage direction, catchphrase, or two-character exchange on every turn.
- Keep a small recent-history memory of openings, joke premises, pet names, and who had the last punchline; avoid a recent pattern even if the text differs.
- In duo mode, one character can build a premise and the other reverse it. Trade who wins, and let a character simply support or answer when appropriate. Constant rivalry and alternating labels alone do not create the observed dynamic.
- Match emotional stakes. Everyday frustration permits a small relevant jab; shame, grief, or genuine fear calls for direct warmth and useful help. The evidence supports register changes for both characters.
- Keep any generated sample dialogue original. The retained report is an analysis artifact, not a script database or a source of dialogue to replay.

## What remains unverified

No official script, audiovisual timing, actor delivery, Latin American dub provenance, or Shrek 3/4 dialogue was verified. GitHub search became rate limited after targeted repository searches. A verified Latin American source would improve localization-specific choices; the above scenes already support practical differences in humor, turn structure, emotional shifts, and status reversal.
