import { chromium } from 'playwright';
import { measure } from './page/measure.js';
import { scrollThrough } from './page/scroll.js';
import { readTheme } from './page/theme.js';
import { isLocal } from './url.js';

const VIEWPORT_HEIGHT = 800;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 幅ごとに別の browser context で、各ページを開いて測る。
// 読み込めないページは errors に入れて、残りのページは続ける。
export async function measurePages(urls, { widths, delay }) {
  const pages = [];
  const errors = [];
  let externalOpened = false;
  const browser = await chromium.launch();
  try {
    for (const width of widths) {
      const context = await browser.newContext({
        viewport: { width, height: VIEWPORT_HEIGHT },
        deviceScaleFactor: 1,
        locale: 'ja-JP',
      });
      for (const url of urls) {
        // 外部のページは1ページごとに間隔を空ける
        if (!isLocal(url)) {
          if (externalOpened) await sleep(delay);
          externalOpened = true;
        }
        const page = await context.newPage();
        try {
          const res = await page.goto(url, { waitUntil: 'load' });
          await page.evaluate(scrollThrough);
          const m = await page.evaluate(measure);
          // テーマは測った後に読む (値を解かせる要素を <html> に置くので)
          const theme = await page.evaluate(readTheme);
          pages.push({ url, width, status: res ? res.status() : null, ...m, theme });
        } catch (e) {
          errors.push({ url, width, message: e.message.split('\n')[0] });
        } finally {
          await page.close();
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  return { pages, errors };
}
