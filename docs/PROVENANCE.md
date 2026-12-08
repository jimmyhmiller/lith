# Native foundation provenance

Copied from local jim-coil-rewrite at 702d2eecd77dfee3350e4282fb131b56d84cb2de on 2026-11-17. The source working tree has unrelated uncommitted UI changes; copied foundation files are recorded below. Original checkout is untouched. Namespace and application storage/service identifiers changed to Lith. Ghostty remains pinned by scripts/ghostty/pinned.py; its local cache is independently fingerprinted.

src/native.coil sha256=40b75d06a87cd765ce303808e3a3e956f927652c27bfe8049aa6dd9e8d1c67bc
src/objc.coil sha256=12826151b8450840df527b22f07593c6c613b269b92b41ca500a3e7c837ce11b
src/terminal.coil sha256=71a66ba10ddebdf2e5509ca5f1f11326ff5f802ac9925f06e91a3b530f2f5934
src/ghostty.coil sha256=fad54317a3b288ffe5b2b3be4790355c1e99fecf99fa01a38788dc3500ab23af
src/sessions.coil sha256=6247651bea72d5c9b6e79d0a21db9d596b5a34954e58437eac528b2a61d1beb4
src/image_original.coil sha256=d843cb378049367e59752dd4c1fab45720670c1d5dc25de1b37e2eebd93ab301
src/timings.coil sha256=52fcc1888452150f974efc8ed75da2e4a605ac28e46e1d919f16d130b9129dae
src/timing_model.coil sha256=d7ac95b089112f41ba1a6b217ea6b18caf29ec6db1173fb1cfa56ff4ed640313
src/canvas_model.coil sha256=976d10f15ee0e3abd17c6ec7fc4ef78c82365b89bf4dfa756b1c4deab8d85769
src/animation.coil sha256=3f29d51e9272d92de24925d35c3e5b6abc2536cdc27a721600cfc11a37d016c6
src/storage.coil sha256=227914a9decbbac02b30eb023ff6730d297eca563c661074bfe2786a44d90992
src/runtime.coil sha256=e743e02b3888ed5222ba50b6c73abe9cbb138b42553d4e854d18950e54cee871

The same source also supplied the standalone session tests, remote socket transport,
and JSON wire helpers. Lith uses independent data directories and does not attach to
Jim sessions. The `jim_session_*` exported C symbol names are intentionally retained
because the pinned Ghostty transport adapter links against that ABI. They do not
select Jim's storage or session ownership.

Dictation (`src/speech_engine.coil`, `src/speech_server.coil`, `src/speech_talk.coil`,
`src/speech.coil`) started from jim-coil-rewrite at df42b7de63f77e9b1e34851141a3e916349ee896
and was largely rewritten. The phrase rules and the Phonon server protocol are the same, so
Lith can use a Phonon server or install that Jim made.

src/dictation_core.coil sha256=bcf2abf82d57a7bbb7ad0e971af41061109e40e33748952677d39b5d3c9b0eac
src/dictation.coil sha256=21e7db338dbe9b66e38b87e251e645b66cea77a9d053e7b7aded4817051bc573
