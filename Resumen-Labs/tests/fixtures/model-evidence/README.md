# Historical verifier test fixtures

These exact bytes are inputs for unit tests of the retired model-evidence reuse verifier. They were extracted from the commits and paths in manifest.json. The historical report hash is independently pinned by MODEL_REPORT_SHA256 in scripts/model-evidence.mjs.

Fixtures are not accepted as production provenance, are not a current Windows report and do not certify a new model run. The public repository intentionally omits the old private Git history. verifyReusedModelEvidence must fail when its exact historical Git objects are missing; that behavior is tested against the actual public repository.

The runtime comparison still checks exact permitted transformations, all negative mutations, file presence and mode. The current cut-studio installer is independently tested through the real installed HTTP/FFmpeg flow and does not reuse legacy model evidence.
