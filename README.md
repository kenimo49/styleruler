# styleruler

Count the style drift your pages actually render.

サイトを実際にブラウザで開き、画面に出た文字サイズ・行間・色・余白の種類を数えて、
自分で決めた目盛りから外れた値、ほぼ同じだが違う値、ほかのページから浮いているページ、
日本語として読みにくい組み方を、ページと要素まで指します。

AI っぽいかどうかは見ません。見るのは、そのサイトが自分の目盛りを守っているかと、ページ同士がそろっているかだけです。

状態: 開発中 (段1)。設計は [docs/DESIGN.md](docs/DESIGN.md)。

## 使い方 (開発中)

```
styleruler <url|file>... [--sitemap <url>] [--widths 1366,390] [--max-pages 30] [--group-depth <n>] [--delay 3000] [--scale 12,14,16,...] [--json | --markdown]
```

sitemap のページが `--max-pages` を超えるときは、グループごとに均等に選びます。グループは最初の階層 (`/learn/`) ですが、
最初の階層が言語の接頭辞 (`/ja/`・`/pt-br/` など) なら2階層目まで (`/ja/learn/`) で、言語ごとに均等に回します。
`--group-depth <n>` を付けると言語は見ず、先頭から n 階層までで分けます。

画面だけで測れる観点 (F1 F2 F3 F4 F6 F7 J1 J2 J3 C1 C2 P1、[docs/DESIGN.md](docs/DESIGN.md) §3) を判定して、
既定は端末の表、`--markdown` は Markdown の表、`--json` は計測結果に `summary`・`findings`・`groups` を足した JSON で出します。
`findings` は指摘1件ずつ (ページ・幅ごと)、`groups` は同じ観点・同じ値でページ・幅だけが違う指摘を1つにまとめたもので
(F7 は 12px 未満の値ごと)、表はまとめた指摘を1行ずつ出します。
F3 の目盛りは既定で Tailwind の段 (12/14/16/18/20/24/30/36/48/60/72/96/128px)。`--scale` (px、カンマ区切り) で差し替えます。

終了コード: 0 = 指摘なし / 2 = 指摘あり / 1 = 測れなかったページがある

## License

MIT
