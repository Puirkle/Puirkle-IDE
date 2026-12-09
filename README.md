<p align="center">
  <img src="assets/brand/puirkle-logo-1024.png" alt="Puirkle IDE logo" width="160" />
</p>

<h1 align="center">Puirkle IDE</h1>

<p align="center">A friendly code editor for many languages, with plain-language error help and a Learning mode.</p>

## Download

Get the installer for your system from the [latest release](https://github.com/Puirkle/Puirkle-IDE/releases/latest):

| System | File |
|---|---|
| Windows | `…_x64-setup.exe` (or `…_x64_en-US.msi`) |
| macOS (Apple Silicon) | `…_aarch64.dmg` |
| macOS (Intel) | `…_x64.dmg` |
| Linux | `…_amd64.AppImage`, `…_amd64.deb` or `…x86_64.rpm` |

## What it does

- Edit and run Java, Python, JavaScript/TypeScript, C/C++, C#, Go, Kotlin, Rust, Bash, SQL, R, Swift, HTML/CSS and more.
- Errors and crashes explained in plain words, in 16 languages.
- Small mistakes (a missing `;`, an unused import) found and fixed with one click, or automatically if you choose.
- Language tools install per user from inside the app: no admin rights needed.
- Themes, snippets and syntax colouring from Open VSX, plus theme, keymap and snippet import from VS Code, JetBrains, Sublime and TextMate.

## Build from source

Needs Node.js 20+ and Rust.

```sh
npm install
npx tauri dev      # run in development
npx tauri build    # build installers into src-tauri/target/release/bundle
```
