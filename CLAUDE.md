# ウィキゴルフ：作業のきまり

- やりとりは日本語で。
- 変更が終わってテスト（`node tests/e2e.js`、`python3 -m http.server 8123` を立ててから）が通ったら、聞かずに作業ブランチへコミット・プッシュし、そのまま main にも fast-forward でマージしてプッシュする（サイトにすぐ反映させるため）。
- リリースのたびに `?v=N` を上げる：`sed -i 's/?v=N/?v=N+1/g' js/*.js index.html`。
