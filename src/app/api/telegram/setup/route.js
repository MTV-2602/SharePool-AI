import { NextResponse } from 'next/server';
import { getSettings } from '@/lib/localDb';

export async function GET(request) {
  try {
    const settings = await getSettings().catch(() => ({}));
    const botToken = process.env.TELEGRAM_BOT_TOKEN || settings?.TELEGRAM_BOT_TOKEN;
    if (!botToken) {
      return NextResponse.json({
        ok: false,
        error: 'TELEGRAM_BOT_TOKEN is not configured in environment or settings.'
      }, { status: 400 });
    }

    const configuredUrl = process.env.NEXT_PUBLIC_CLOUD_URL || process.env.CLOUD_URL || process.env.NEXT_PUBLIC_BASE_URL || "";
    let webhookUrl = "";
    if (configuredUrl) {
      webhookUrl = `${String(configuredUrl).trim().replace(/\/+$/, "")}/api/telegram/webhook`;
    } else {
      let host = request.headers.get("host") || "";
      if (host.startsWith("api.")) host = host.slice(4);
      const protocol = request.headers.get("x-forwarded-proto") || "https";
      if (!host) {
        return NextResponse.json({
          ok: false,
          error: "Cannot determine host name from request headers."
        }, { status: 400 });
      }
      webhookUrl = `${protocol}://${host}/api/telegram/webhook`;
    }

    const webhookSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || settings?.TELEGRAM_WEBHOOK_SECRET || "").trim();
    const secretParam = webhookSecret ? `&secret_token=${encodeURIComponent(webhookSecret)}` : "";
    const registerUrl = `https://api.telegram.org/bot${botToken}/setWebhook?url=${encodeURIComponent(webhookUrl)}${secretParam}`;

    console.log(`[Telegram Setup] Registering webhook to: ${webhookUrl}`);
    const res = await fetch(registerUrl);
    const result = await res.json();

    return NextResponse.json({
      ok: true,
      message: `Attempted to register Telegram Webhook`,
      webhookUrl,
      hasSecretToken: Boolean(webhookSecret),
      telegramResponse: result
    });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      error: err.message
    }, { status: 500 });
  }
}
