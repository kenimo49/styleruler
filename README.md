# styleruler

Count the style drift your pages actually render.

サイトを実際にブラウザで開き、画面に出た文字サイズ・行間・色・余白の種類を数えて、
自分で決めた目盛りから外れた値、ほぼ同じだが違う値、ほかのページから浮いているページ、
日本語として読みにくい組み方を、ページと要素まで指します。

AI っぽいかどうかは見ません。見るのは、そのサイトが自分の目盛りを守っているかと、ページ同士がそろっているかだけです。

状態: 開発中 (段1)。設計は [docs/DESIGN.md](docs/DESIGN.md)。

## 使い方 (開発中)

```
styleruler <url|file>... [--sitemap <url>] [--widths 1366,390] [--max-pages 30] [--delay 3000] --json
```

今はページごとの集計 (文字サイズ・書体・太さ・行間・字間・色・その組み合わせを文字数で数えたもの) を JSON で出すところまでです。

## License

MIT
