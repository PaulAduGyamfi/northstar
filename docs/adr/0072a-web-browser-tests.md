# Offline web browser tests

Accepted for NS-431.

Static markup cannot exercise queue actions, and DOM emulation cannot measure real horizontal overflow. Use the same Chromium binary as gateway tests. Compile the web styles with PostCSS and bundle interactive components with esbuild. Keep all three dependencies development-only at versions already present in the workspace. Run offline with a stub router and synthetic responses. This checks real layout and React interactions without starting a server. It does not test Next navigation or backend persistence.
