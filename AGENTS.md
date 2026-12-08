# Lith development

## Preserve the user’s focus

Do not steal focus. Running Lith, GUI tests, and builds is fine as long as nothing activates, comes to the front, or takes keyboard input from what the user is doing. `scripts/verify.py` and a plain launch both activate the app, so run them only when the user asks, or in a way that keeps Lith in the background.

Use an isolated `LITH_DATA_DIR` and `LITH_SESSION_DIR` for test instances. Do not change the state of the user’s own running Lith, or restart it, unless they ask.
