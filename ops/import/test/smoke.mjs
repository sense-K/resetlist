// No database, public network, or credentials required.
import '../worker.mjs'
import { chromium } from 'playwright'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  const page = await browser.newPage()
  await page.setContent('<title>리세리스트</title>')
  console.log(await page.title(), browser.version())
} finally {
  await browser.close()
}
