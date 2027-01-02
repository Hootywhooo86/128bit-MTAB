# PixPlay for Windows, in Blood

The new Windows app, written in [Blood](https://github.com/anomalyco/blood) (MIT licence),
pinned to 0.0.30. So far it is a window with tabs. `desktop/` (Electron) stays the app people
download until this one can replace it.

Blood is early pre-alpha and its Windows support is experimental: expect breaking changes, and
move the pin on purpose.

## Set up

Linux or macOS (read the script first): `sh install.sh --version 0.0.30` from
`tools/install/` in the Blood repository. Windows: see `docs/windows-bootstrap.md` there.

    cd windows
    blood check
    blood test
    blood build pixplay.main -o PixPlay.exe   # on Windows, with LLVM and VS Build Tools

## Still to solve

- Video: Blood has no video player or web view, so one (mpv, for example) has to be connected
  through its C interface.
- Everything in `app/`: none of its TypeScript can be reused here.
