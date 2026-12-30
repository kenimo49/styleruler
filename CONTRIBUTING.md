# Contributing

## issue と PR

- 不具合と提案は [issue](https://github.com/kenimo49/styleruler/issues) で受け付けます
- 外からの PR は受け付けていません。送られても閉じます (直すのは作者が行います)
- 脆弱性は issue でなく [SECURITY.md](SECURITY.md) の方法で知らせてください

## 手元でのテスト

Node 22 以上で:

```
npm ci
npx playwright install chromium
npm test
```

- テストはブラウザ (Playwright の Chromium) を使って、テスト用の HTML を実際に開いて測ります
- 日本語の文字を測るテストがあるので、日本語の書体 (Noto Sans CJK など) が要ります。Ubuntu なら `sudo apt-get install -y fonts-noto-cjk` で入ります
