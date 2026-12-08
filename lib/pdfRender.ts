// HTML 문자열을 서버에서 PDF로 렌더링하는 공용 유틸 (puppeteer 기반).
// generate-pdf 라우트와 superadmin 미저장 이력 PDF 생성에서 공유한다.

async function launchBrowser() {
  if (process.env.NODE_ENV === 'production') {
    const chromium = (await import('@sparticuz/chromium')).default;
    const puppeteer = (await import('puppeteer-core')).default;
    return puppeteer.launch({
      args: puppeteer.defaultArgs({ args: chromium.args, headless: 'shell' }),
      executablePath: await chromium.executablePath(),
      headless: 'shell',
    });
  } else {
    const puppeteer = (await import('puppeteer')).default;
    return puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
  }
}

export async function renderHtmlToPdf(html: string): Promise<Buffer> {
  let browser;
  try {
    browser = await launchBrowser();
    const page = await browser.newPage();
    const htmlBase64 = Buffer.from(html, 'utf-8').toString('base64');
    await page.goto(`data:text/html;base64,${htmlBase64}`, {
      waitUntil: 'networkidle2',
      timeout: 30000,
    });
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '20px', right: '20px', bottom: '20px', left: '20px' },
    });
    return pdfBuffer as Buffer;
  } finally {
    if (browser) await browser.close();
  }
}
