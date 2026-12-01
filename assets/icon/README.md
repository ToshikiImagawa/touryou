# icon

- 正本: `icon.svg`（正式のアイコン。1024×1024 の viewBox）。
- 書き出し: `icon-512.png`（512×512。mcpb の manifest の `icon` など）、`social-preview-1280x640.png`（GitHub の social preview。1280×640。明るい背景の中央にアイコンを置く）。
- 書き出し直すときは、`icon.svg` から同じ大きさで書き出す（例: `rsvg-convert -w 512 -h 512 icon.svg -o icon-512.png`）。
- Claude・Anthropic のロゴ（放射状の線・星形）に似せない。
- メニューバー用: `menubar-template.png`（18×18）と、その 2 倍の大きさの版（36×36。名前の末尾に 2x の印が付く）。`icon-512.png` の明るい部分（屋根・鉢巻）だけを黒で残し、背景を透明にしたテンプレート画像（macOS が明るさに合わせて色を付ける）。`scripts/dist-build.sh` が `TouRyou.app/Contents/Resources` に入れる。
- アプリのアイコン（macOS 26 の新形式）: 元データは `touryou.icon`（Icon Composer の形式。レイヤーは `Assets/roof.svg`・`Assets/headband.svg`、背景は明・暗で色を変える。`icon.svg` の屋根と鉢巻を分けたもの）。書き出した成果物 `Assets.car`（明・暗・色合いを含む）と `AppIcon.icns`（旧形式。macOS 25 以前や `CFBundleIconFile` 用）をコミットしてあり、`scripts/dist-build.sh` が `TouRyou.app/Contents/Resources` へコピーする（CI の Xcode に依存しない）。
- 作り直すとき（Xcode 26 の入った Mac で）: `xcrun actool touryou.icon --compile <出力先> --output-format human-readable-text --notices --warnings --errors --output-partial-info-plist <出力先>/partial.plist --app-icon touryou --include-all-app-icons --enable-on-demand-resources NO --development-region en --target-device mac --minimum-deployment-target 26.0 --platform macosx`。出力の `Assets.car` と `touryou.icns`（`AppIcon.icns` に改名）を、ここに置き直す。`Info.plist` の `CFBundleIconName` は `touryou`。
