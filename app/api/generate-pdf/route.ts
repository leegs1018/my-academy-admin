import { NextResponse } from 'next/server';
import { renderHtmlToPdf } from '@/lib/pdfRender';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { htmlBase64 } = await request.json() as { htmlBase64: string };

    if (!htmlBase64) {
      return NextResponse.json({ error: 'HTML 내용이 없습니다.' }, { status: 400 });
    }

    const html = Buffer.from(htmlBase64, 'base64').toString('utf-8');
    const pdfBuffer = await renderHtmlToPdf(html);

    return new Response(pdfBuffer as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="document.pdf"',
      },
    });
  } catch (error) {
    console.error('[generate-pdf] 오류:', error);
    return NextResponse.json({ error: 'PDF 생성에 실패했습니다.' }, { status: 500 });
  }
}
