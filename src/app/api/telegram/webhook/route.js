import { NextResponse } from 'next/server';
import { getAdapter } from '@/lib/db/driver';
import { getSettings } from '@/lib/localDb';
import { sendBackupToChat, isUserAllowed, getStats, getServerMetrics } from '@/lib/telegramBackup';
import { addManualStockItems, getProductBySkuKey, listOrders, listProducts, listSuppliers } from '@/lib/reseller/db';
import { checkProductStock, fulfillOrder } from '@/lib/reseller/service';
import { datammoAdapter } from '@/lib/reseller/adapters/datammo';
import { getSupplierAdapter } from '@/lib/reseller/adapters';

const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

// Keyboard layout for authorized users
const MAIN_KEYBOARD = {
  keyboard: [
    [{ text: '🛒 Kho & Đơn Hàng' }, { text: '💰 Số Dư Các Shop' }],
    [{ text: '📦 Lấy Backup Data Ngay' }, { text: '📊 Trạng Thái Hệ Thống' }],
    [{ text: '👥 Danh Sách Tài Khoản' }, { text: '🔑 Danh Sách Client Key' }],
    [{ text: 'ℹ️ Hướng Dẫn' }]
  ],
  resize_keyboard: true,
  persistent: true
};

function escapeHtml(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function maskEmail(email = '') {
  const parts = email.split('@');
  if (parts.length !== 2) return email;
  const name = parts[0];
  const domain = parts[1];
  if (name.length <= 4) return `${name.slice(0, 1)}***@${domain}`;
  return `${name.slice(0, 2)}***${name.slice(-2)}@${domain}`;
}

function maskKey(key = '') {
  if (!key || key.length < 12) return key;
  return `${key.slice(0, 8)}...${key.slice(-4)}`;
}

function parseCourseraSheetAccounts(text = '') {
  const lines = text
    .replace(/\r/g, '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);

  const accounts = [];
  for (const line of lines) {
    if (!line.includes(',') || !line.includes('@')) return [];
    const parts = line.split(',').map(part => part.trim());
    if (parts.length < 2 || parts.length > 3) return [];
    const [email, password, courseCode] = parts;
    if (!email || !password || !EMAIL_REGEX.test(email)) return [];
    accounts.push({
      email: email.toLowerCase(),
      password,
      courseCode: courseCode || ''
    });
  }
  return accounts;
}

async function pushToGoogleSheet(scriptUrl, sheetName = '', data = []) {
  const cleanUrl = String(scriptUrl || '').replace(/[\r\n\s]/g, '').trim();
  if (!cleanUrl) {
    throw new Error('Google Sheet script URL is not configured.');
  }
  const res = await fetch(cleanUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sheetName, data })
  });
  if (!res.ok) {
    throw new Error(`Google Script returned HTTP ${res.status}`);
  }
  const responseText = await res.text();
  try {
    return JSON.parse(responseText);
  } catch {
    return { success: true, raw: responseText };
  }
}

export async function POST(request) {
  try {
    let settings = {};
    try {
      settings = (await getSettings()) || {};
    } catch (e) {
      console.warn('[Telegram Webhook] getSettings fallback:', e?.message);
    }

    const botToken = process.env.TELEGRAM_BOT_TOKEN || settings?.TELEGRAM_BOT_TOKEN;
    if (!botToken) {
      return NextResponse.json({ ok: false, error: 'TELEGRAM_BOT_TOKEN not configured' });
    }

    const expectedWebhookSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || settings?.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (expectedWebhookSecret) {
      const providedSecret = request.headers.get('x-telegram-bot-api-secret-token') || '';
      if (providedSecret !== expectedWebhookSecret) {
        return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
      }
    }

    const sendTelegramMessage = async (chatId, text, extraOptions = {}) => {
      try {
        const payload = {
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
          reply_markup: MAIN_KEYBOARD,
          ...extraOptions
        };
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch (err) {
        console.error('[Telegram Send Error]', err.message);
      }
    };

    let update;
    try {
      update = await request.json();
    } catch {
      return NextResponse.json({ ok: true, message: 'Invalid JSON payload' });
    }

    const message = update?.message;
    if (!message) return NextResponse.json({ ok: true });

    const chatId = message.chat?.id;
    const senderId = message.from?.id || chatId;
    const text = String(message.text || '').trim();

    if (!chatId) return NextResponse.json({ ok: true });

    // 🔒 Security: Check allowed users
    if (!isUserAllowed(senderId) && !isUserAllowed(chatId)) {
      await sendTelegramMessage(
        chatId,
        `⛔ <b>Từ chối truy cập!</b>\nBạn không có quyền tương tác với bot này.\nID của bạn: <code>${senderId}</code>`
      );
      return NextResponse.json({ ok: true });
    }

    // 📦 1. TẢI BACKUP DATABASE (Button or Command)
    if (text === '📦 Lấy Backup Data Ngay' || text === '/backup' || text === '/getdb') {
      await sendTelegramMessage(chatId, `⏳ <i>Đang đóng băng cơ sở dữ liệu SQLite và nén file an toàn...</i>`);
      try {
        const res = await sendBackupToChat({ chatId, botToken, trigger: 'manual' });
        console.log(`[Telegram Webhook] Đã gửi backup cho chat ${chatId}: ${res.filename} (${res.gzSizeKB} KB)`);
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ <b>Lỗi tạo bản sao lưu:</b> ${err.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    // 📊 2. TRẠNG THÁI HỆ THỐNG (VPS Hardware Metrics & Accounts)
    if (text === '📊 Trạng Thái Hệ Thống' || text === '/status') {
      try {
        const stats = await getStats();
        const vps = getServerMetrics();

        const statusMsg = [
          `<b>📊 TRẠNG THÁI HỆ THỐNG VPS & 9ROUTER</b>`,
          `━━━━━━━━━━━━━━━━━━━`,
          `🖥 <b>THÔNG SỐ MÁY CHỦ VPS:</b>`,
          `• <b>CPU Load:</b> <code>${vps.cpuLoad}</code>`,
          `• <b>RAM VPS:</b> <code>${vps.mem.usedMB} MB / ${vps.mem.totalMB} MB (${vps.mem.percent}%) — Trống: ${vps.mem.freeMB} MB</code>`,
          `• <b>Ổ cứng (Disk):</b> <code>${vps.disk.usedGB} GB / ${vps.disk.totalGB} GB (Trống: ${vps.disk.freeGB} GB)</code>`,
          `• <b>Uptime hệ thống:</b> <code>${vps.uptimeStr}</code>`,
          `• <b>RAM tiến trình 9Router:</b> <code>${vps.nodeMemMB} MB</code>`,
          `━━━━━━━━━━━━━━━━━━━`,
          `🤖 <b>TÀI KHOẢN AI ĐANG KẾT NỐI:</b>`,
          `• <b>Antigravity:</b> <code>${stats.agActive}</code> hoạt động${stats.agInactive > 0 ? ` (<code>${stats.agInactive}</code> lỗi 401)` : ''}`,
          `• <b>Claude Code:</b> <code>${stats.claudeCount}</code> tài khoản`,
          `• <b>OpenAI Codex:</b> <code>${stats.codexCount}</code> tài khoản`,
          `• <b>Client Keys quản lý:</b> <code>${stats.clientKeysCount}</code> keys`,
          `🗄 <b>Cơ sở dữ liệu:</b> <code>SQLite (Local VPS)</code>`,
          ``,
          `<i>Bấm nút bên dưới để lấy bản sao lưu ngay lập tức.</i>`
        ].join('\n');

        await sendTelegramMessage(chatId, statusMsg);
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi đọc trạng thái: ${err.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    // 👥 3. DANH SÁCH TÀI KHOẢN THEO NHÓM
    if (text === '👥 Danh Sách Tài Khoản' || text === '/accounts') {
      try {
        const adapter = await getAdapter();
        const accounts = (await adapter.all('SELECT id, provider, authType, email, name, isActive FROM providerConnections ORDER BY provider, id')) || [];

        if (accounts.length === 0) {
          await sendTelegramMessage(chatId, `ℹ️ Chưa có tài khoản AI nào được cấu hình trong SQLite.`);
          return NextResponse.json({ ok: true });
        }

        const lines = [
          `<b>👥 DANH SÁCH TÀI KHOẢN AI (${accounts.length} KẾT NỐI)</b>`,
          `━━━━━━━━━━━━━━━━━━━`
        ];

        // Group by provider
        const grouped = {};
        for (const acc of accounts) {
          const prov = acc.provider || 'khác';
          if (!grouped[prov]) grouped[prov] = [];
          grouped[prov].push(acc);
        }

        const providerNames = {
          antigravity: '🤖 Antigravity (Google)',
          codex: '🧠 OpenAI Codex',
          claude: '✨ Claude Code',
          anthropic: '✨ Anthropic Official',
          gemini: '💎 Google Gemini API'
        };

        for (const [prov, list] of Object.entries(grouped)) {
          const header = providerNames[prov] || `🔹 ${prov.toUpperCase()}`;
          lines.push(`<b>${header} (${list.length}):</b>`);
          list.forEach((acc, idx) => {
            const statusIcon = acc.isActive ? '🟢' : '🔴';
            const statusText = acc.isActive ? '' : ' <i>(Tắt/Lỗi)</i>';
            const display = acc.email ? maskEmail(acc.email) : (acc.name || acc.id?.slice(0, 8));
            lines.push(`  ${idx + 1}. ${statusIcon} <code>${display}</code>${statusText}`);
          });
          lines.push(``);
        }

        await sendTelegramMessage(chatId, lines.join('\n'));
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi đọc danh sách tài khoản: ${err.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    // 🔑 4. DANH SÁCH CLIENT KEYS
    if (text === '🔑 Danh Sách Client Key' || text === '/keys') {
      try {
        const adapter = await getAdapter();
        const keys = (await adapter.all('SELECT key, label, quota_tokens, used_tokens, active FROM client_keys ORDER BY created_at DESC')) || [];

        if (keys.length === 0) {
          await sendTelegramMessage(chatId, `ℹ️ Chưa có Client Key nào trong hệ thống.`);
          return NextResponse.json({ ok: true });
        }

        const lines = [
          `<b>🔑 DANH SÁCH CLIENT KEYS (${keys.length})</b>`,
          `━━━━━━━━━━━━━━━━━━━`
        ];

        keys.forEach((k, idx) => {
          const statusIcon = k.active ? '🟢' : '🔴';
          const label = k.label || 'Không tên';
          const masked = maskKey(k.key);
          const used = Number(k.used_tokens || 0).toLocaleString();
          lines.push(`${idx + 1}. ${statusIcon} <b>${label}</b>`);
          lines.push(`   Key: <code>${masked}</code>`);
          lines.push(`   Đã dùng: <code>${used}</code> tokens`);
        });

        await sendTelegramMessage(chatId, lines.join('\n'));
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi đọc danh sách client key: ${err.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    // ℹ️ 5. HƯỚNG DẪN / HELP / START
    if (text === '/start' || text === '/help' || text === 'ℹ️ Hướng Dẫn' || text === '/menu') {
      const welcome = [
        `<b>👋 XIN CHÀO BẠN ĐẾN VỚI 9ROUTER BOT!</b>`,
        ``,
        `Bot hỗ trợ quản trị hệ thống và sao lưu cơ sở dữ liệu tự động.`,
        ``,
        `<b>Các chức năng chính:</b>`,
        `• <b>🛒 Kho &amp; Đơn Hàng:</b> Xem tổng tồn thực tế cộng dồn từng nguồn &amp; đơn gần đây.`,
        `• <b>💰 Số Dư Các Shop:</b> Kiểm tra số dư ví DataMMO, Canboso, Dmobot ngay trên Telegram.`,
        `• <b>📦 Lấy Backup Data Ngay:</b> Nhận file nén <code>.sqlite.gz</code> chứa toàn bộ tài khoản &amp; key ngay lập tức.`,
        `• <b>📊 Trạng Thái Hệ Thống:</b> Xem thông số máy chủ VPS (CPU, RAM, Ổ cứng, Uptime) &amp; tài khoản AI.`,
        `• <b>👥 Danh Sách Tài Khoản:</b> Xem danh sách chi tiết các tài khoản theo nhóm (Antigravity, Codex, Claude).`,
        `• <b>🔑 Danh Sách Client Key:</b> Tra cứu mức độ sử dụng token của các key.`,
        ``,
        `<b>Lệnh Kho &amp; Cầu Bán:</b>`,
        `• <code>/kho</code> — Xem sản phẩm &amp; tổng tồn thực tế từng nguồn`,
        `• <code>/ton &lt;sku_key&gt;</code> — Kiểm tra chi tiết tồn kho &amp; link của 1 SP`,
        `• <code>/sodu</code> — Kiểm tra số dư tất cả nguồn hàng (DataMMO, Canboso, Dmobot)`,
        `• <code>/datammo</code> — Xem ví & đơn dịch vụ DataMMO`,
        `• <code>/donhang</code> — Xem 10 đơn gần nhất`,
        `• <code>/nhap &lt;sku_key&gt;</code> (xuống dòng dán từng dòng hàng) — Nạp kho thủ công`,
        `• <code>/layhang &lt;sku_key&gt; [số_lượng]</code> — Lấy/xuất hàng từ nguồn ưu tiên`,
        ``,
        `<i>⏰ Hệ thống cũng sẽ tự động gửi bản sao lưu mới nhất vào lúc 00:00 hàng ngày.</i>`
      ].join('\n');

      await sendTelegramMessage(chatId, welcome);
      return NextResponse.json({ ok: true });
    }

    // 🛒 6. KHO & ĐƠN HÀNG (/kho) — Check tồn tổng live tất cả nguồn
    if (text === '🛒 Kho & Đơn Hàng' || text === '/kho') {
      try {
        const products = await listProducts();
        const suppliers = await listSuppliers();
        const recent = await listOrders({ limit: 5 });

        const lines = [
          `<b>🛒 KHO HÀNG &amp; CẦU BÁN (${products.length} SP · ${suppliers.length} NGUỒN)</b>`,
          `━━━━━━━━━━━━━━━━━━━`,
        ];

        if (products.length === 0) {
          lines.push(`<i>Chưa có sản phẩm nào. Tạo trên Dashboard → Kho &amp; Cầu Bán.</i>`);
        } else {
          const shownProducts = products.slice(0, 12);
          const stockResults = await Promise.all(
            shownProducts.map((p) =>
              checkProductStock(p).catch((err) => ({ ok: false, stock: p.manual_stock, error: err.message, breakdown: [] }))
            )
          );
          shownProducts.forEach((p, idx) => {
            const st = p.active ? '🟢' : '🔴';
            const check = stockResults[idx] || {};
            const totalStock = check.ok ? check.stock : p.manual_stock;
            const detail = (check.breakdown || [])
              .map((b) => {
                if (b.disabled) return `${escapeHtml(b.supplierName)}: <b>0</b> (tắt)`;
                if (b.overMaxPrice) {
                  return `${escapeHtml(b.supplierName)}: <b>0</b> (giá ${Number(b.unitPrice || 0).toLocaleString('vi-VN')} &gt; trần ${Number(b.maxPrice || 0).toLocaleString('vi-VN')})`;
                }
                const capNote = b.cappedByBalance
                  ? ` (shop: ${b.rawStock}, ví đủ: ${b.maxAffordable ?? 0})`
                  : '';
                return `${escapeHtml(b.supplierName)}: <b>${b.stock}</b>${capNote}${b.error ? ` (lỗi)` : ''}`;
              })
              .join(' | ');
            lines.push(`${idx + 1}. ${st} <b>${escapeHtml(p.name)}</b>`);
            lines.push(`   Mã: <code>${escapeHtml(p.sku_key)}</code> · Tổng tồn: <b>${totalStock}</b>`);
            lines.push(`   ${detail || `Kho tay: <b>${p.manual_stock}</b>`}`);
          });
        }

        if (recent.length > 0) {
          lines.push('', `<b>🧾 ĐƠN GẦN ĐÂY:</b>`);
          recent.forEach((o) => {
            const icon = o.status === 'completed' ? '✅' : o.status === 'pending' ? '⏳' : '❌';
            lines.push(`${icon} <code>${escapeHtml(o.external_order_id)}</code> · ${escapeHtml(o.sku_key)} x${o.quantity} (${escapeHtml(o.supplier_type || '-')})`);
          });
        }

        lines.push(
          '',
          `<i>• Bấm <b>💰 Số Dư Các Shop</b> để xem ví Canboso / Dmobot / DataMMO.</i>`,
          `<i>• Gõ <code>/nhap &lt;sku_key&gt;</code> + xuống dòng để nạp kho, hoặc <code>/layhang &lt;sku_key&gt; 1</code> để xuất hàng.</i>`
        );
        await sendTelegramMessage(chatId, lines.join('\n'));
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi đọc kho hàng: ${escapeHtml(err.message)}`);
      }
      return NextResponse.json({ ok: true });
    }

    // 🔍 6b. CHECK TỒN CHI TIẾT 1 SẢN PHẨM (/ton <sku_key> hoặc /check <sku_key>)
    if (text.startsWith('/ton') || text.startsWith('/check')) {
      const skuKey = text.split(/\s+/)[1];
      if (!skuKey) {
        await sendTelegramMessage(chatId, `💡 Cách dùng: <code>/ton ma_san_pham</code>`);
        return NextResponse.json({ ok: true });
      }
      const check = await checkProductStock(skuKey);
      if (!check.ok) {
        await sendTelegramMessage(chatId, `❌ ${escapeHtml(check.error)}`);
        return NextResponse.json({ ok: true });
      }
      const p = check.product;
      const originUrl = process.env.NEXT_PUBLIC_BASE_URL || process.env.CLOUD_SYNC_APP_URL || 'https://ainoname.site';
      const baseOrigin = String(originUrl).replace(/\/+$/, '');
      const stockUrl = `${baseOrigin}/api/reseller/input?key=${encodeURIComponent(p.sku_key)}`;
      const buyUrl = `${baseOrigin}/api/reseller/input?key=${encodeURIComponent(p.sku_key)}&order_id={order_id}&quantity={so_luong}`;
      const breakdownLines = (check.breakdown || []).map((b, idx) => {
        if (b.disabled) {
          return `  ${idx + 1}. <b>${escapeHtml(b.supplierName)}</b> (${escapeHtml(b.type)}): <code>0</code> (đang tạm tắt)`;
        }
        const priceNote = b.unitPrice > 0 ? ` · giá ${Number(b.unitPrice).toLocaleString('vi-VN')}` : '';
        const capInfo = b.overMaxPrice
          ? ` (shop còn ${b.rawStock} · vượt trần ${Number(b.maxPrice || 0).toLocaleString('vi-VN')} ${escapeHtml(b.currency || 'VND')})`
          : b.cappedByBalance
            ? ` (shop còn ${b.rawStock} · ví ${Number(b.balance ?? 0).toLocaleString('vi-VN')}/${Number(b.unitPrice ?? 0).toLocaleString('vi-VN')} ${escapeHtml(b.currency || '')})`
            : '';
        return `  ${idx + 1}. <b>${escapeHtml(b.supplierName)}</b> (${escapeHtml(b.type)}): <code>${b.stock}</code>${priceNote}${capInfo}${b.error && !b.overMaxPrice ? ` — ❌ ${escapeHtml(b.error)}` : ''}`;
      });
      await sendTelegramMessage(
        chatId,
        [
          `<b>📦 CHI TIẾT TỒN: ${escapeHtml(p.name)}</b>`,
          `• Mã SKU: <code>${escapeHtml(p.sku_key)}</code>`,
          `• <b>Tổng tồn cộng dồn: <code>${check.stock}</code></b>`,
          ...breakdownLines,
          ``,
          `• URL Tồn kho:\n<code>${escapeHtml(stockUrl)}</code>`,
          `• URL Mua/Thanh toán:\n<code>${escapeHtml(buyUrl)}</code>`,
        ].join('\n')
      );
      return NextResponse.json({ ok: true });
    }

    // 🧾 7. DANH SÁCH ĐƠN HÀNG (/donhang, /orders)
    if (text === '/donhang' || text === '/orders') {
      try {
        const orders = await listOrders({ limit: 10 });
        if (orders.length === 0) {
          await sendTelegramMessage(chatId, `ℹ️ Chưa có đơn hàng nào.`);
          return NextResponse.json({ ok: true });
        }
        const lines = [`<b>🧾 10 ĐƠN HÀNG GẦN NHẤT</b>`, `━━━━━━━━━━━━━━━━━━━`];
        orders.forEach((o, i) => {
          const icon = o.status === 'completed' ? '✅' : o.status === 'pending' ? '⏳' : '❌';
          lines.push(`${i + 1}. ${icon} <code>${o.external_order_id}</code> [${o.channel}]`);
          lines.push(`   ${o.sku_key} x${o.quantity} · Nguồn: <code>${o.supplier_type || 'none'}</code>`);
        });
        await sendTelegramMessage(chatId, lines.join('\n'));
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi đọc đơn hàng: ${err.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    // 💰 8b. SỐ DƯ TẤT CẢ NGUỒN HÀNG (/sodu hoặc nút 💰 Số Dư Các Shop)
    if (text === '💰 Số Dư Các Shop' || text === '/sodu') {
      try {
        const all = await listSuppliers({ includeSecrets: true, activeOnly: true });
        const dbDatammo = all.filter((s) => s.type === 'datammo' && String(s.config?.apiToken || '').trim());
        const envTok = String(process.env.DATAMMO_API_TOKEN || '').trim();
        const datammoList = [...dbDatammo];
        if (envTok && !dbDatammo.some((s) => String(s.config?.apiToken || '').trim() === envTok)) {
          datammoList.unshift({ id: 'env_datammo', name: 'DataMMO (.env)', type: 'datammo', config: {} });
        } else if (datammoList.length === 0) {
          datammoList.push({ id: 'env_datammo', name: 'DataMMO (.env)', type: 'datammo', config: {} });
        }
        const sourcingList = all.filter((s) => s.type !== 'datammo');

        const formatBalLine = async (s) => {
          const adapter = getSupplierAdapter(s.type);
          if (!adapter) return `• ${escapeHtml(s.name)}: ❌ Không có adapter`;
          try {
            const bal = await adapter.getBalance(s);
            if (!bal.ok) return `• <b>${escapeHtml(s.name)}</b>: ❌ <code>${escapeHtml(bal.error)}</code>`;
            const val = bal.balance !== null && bal.balance !== undefined ? Number(bal.balance).toLocaleString('vi-VN') : '-';
            const userTag = bal.username ? ` (${escapeHtml(bal.username)})` : '';
            return `• <b>${escapeHtml(s.name)}</b>${userTag}: <code>${val} ${escapeHtml(bal.currency || '')}</code>`;
          } catch (err) {
            return `• <b>${escapeHtml(s.name)}</b>: ❌ <code>${escapeHtml(err.message)}</code>`;
          }
        };

        const [sellLines, buyLines] = await Promise.all([
          Promise.all(datammoList.map(formatBalLine)),
          Promise.all(sourcingList.map(formatBalLine)),
        ]);
        await sendTelegramMessage(
          chatId,
          [
            `<b>💰 SỐ DƯ KÊNH BÁN &amp; SHOP LẤY HÀNG</b>`,
            `━━━━━━━━━━━━━━━━━━━`,
            `<b>🏷️ Kênh BÁN DataMMO (${sellLines.length}):</b>`,
            ...sellLines,
            ``,
            `<b>🏪 Shop LẤY HÀNG (${buyLines.length}):</b>`,
            ...(buyLines.length > 0 ? buyLines : ['<i>Chưa thêm shop lấy hàng nào.</i>']),
          ].join('\n')
        );
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi đọc số dư: ${escapeHtml(err.message)}`);
      }
      return NextResponse.json({ ok: true });
    }

    // 🏪 8. KIỂM TRA DATAMMO (/datammo) — Tất cả nick DataMMO đang bán
    if (text === '/datammo') {
      try {
        const suppliers = await listSuppliers({ includeSecrets: true, activeOnly: true });
        const dbDatammo = suppliers.filter((s) => s.type === 'datammo' && String(s.config?.apiToken || '').trim());
        const envTok = String(process.env.DATAMMO_API_TOKEN || '').trim();
        const dmAccounts = [...dbDatammo];
        if (envTok && !dbDatammo.some((s) => String(s.config?.apiToken || '').trim() === envTok)) {
          dmAccounts.unshift({ id: 'env_datammo', name: 'DataMMO (.env)', type: 'datammo', config: {} });
        } else if (dmAccounts.length === 0) {
          dmAccounts.push({ id: 'env_datammo', name: 'DataMMO (.env)', type: 'datammo', config: {} });
        }

        const blocks = await Promise.all(
          dmAccounts.map(async (dmSup, idx) => {
            const [prof, prods, svc] = await Promise.all([
              datammoAdapter.getProfile(dmSup),
              datammoAdapter.listSellerProducts(dmSup, { limit: 10 }),
              datammoAdapter.listSellerServiceOrders(dmSup, { status: 'WAITING', limit: 10 }),
            ]);
            if (!prof.ok) {
              return `${idx + 1}. <b>${escapeHtml(dmSup.name)}</b>: ❌ <code>${escapeHtml(prof.data?.message || String(prof.status))}</code>`;
            }
            const p = prof.data?.data || {};
            const sellerCount = prods.ok ? (prods.data?.pagination?.total ?? prods.data?.data?.length ?? 0) : '?';
            const waitCount = svc.ok ? (svc.data?.pagination?.total ?? svc.data?.data?.length ?? 0) : '?';
            return [
              `${idx + 1}. <b>${escapeHtml(dmSup.name)}</b> (<code>${escapeHtml(p.username || '-')}</code>)`,
              `   • Số dư: <code>${Number(p.walletBalance || 0).toLocaleString('vi-VN')}đ</code> · SP Seller: <code>${sellerCount}</code> · WAITING: <code>${waitCount}</code>`,
            ].join('\n');
          })
        );
        await sendTelegramMessage(
          chatId,
          [`<b>🏪 KÊNH BÁN DATAMMO (${dmAccounts.length})</b>`, `━━━━━━━━━━━━━━━━━━━`, ...blocks].join('\n')
        );
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi DataMMO: ${escapeHtml(err.message)}`);
      }
      return NextResponse.json({ ok: true });
    }

    // 📥 9. NẠP KHO THỦ CÔNG (/nhap <sku_key>\nline1\nline2...)
    if (text.startsWith('/nhap')) {
      const rawLines = text.split(/\r?\n/);
      const firstParts = rawLines[0].trim().split(/\s+/);
      const skuKey = firstParts[1];
      const itemLines = rawLines.slice(1).map((l) => l.trim()).filter(Boolean);
      if (!skuKey || itemLines.length === 0) {
        await sendTelegramMessage(
          chatId,
          `💡 <b>Cách dùng:</b>\n<code>/nhap ma_san_pham\ndong_hang_1\ndong_hang_2</code>`
        );
        return NextResponse.json({ ok: true });
      }
      const product = await getProductBySkuKey(skuKey);
      if (!product) {
        await sendTelegramMessage(chatId, `❌ Không tìm thấy sản phẩm có mã <code>${skuKey}</code>.`);
        return NextResponse.json({ ok: true });
      }
      const res = await addManualStockItems(product.id, itemLines, 'telegram');
      const stockInfo = await checkProductStock(product);
      await sendTelegramMessage(
        chatId,
        `✅ Đã nạp <code>${res.added}</code> dòng vào <b>${product.name}</b> (<code>${skuKey}</code>).\n• Tổng tồn khả dụng hiện tại: <code>${stockInfo.stock}</code>`
      );
      return NextResponse.json({ ok: true });
    }

    // 📤 10. LẤY / XUẤT HÀNG QUA TELEGRAM (/layhang <sku_key> [qty] hoặc /ban <sku_key> [qty])
    if (text.startsWith('/layhang') || text.startsWith('/ban')) {
      const parts = text.split(/\s+/);
      const skuKey = parts[1];
      const qty = Math.max(1, parseInt(parts[2] || '1', 10) || 1);
      if (!skuKey) {
        await sendTelegramMessage(chatId, `💡 Cách dùng: <code>/layhang ma_san_pham 1</code>`);
        return NextResponse.json({ ok: true });
      }
      const orderId = `tg_${Date.now()}`;
      const res = await fulfillOrder({
        skuKey,
        quantity: qty,
        orderId,
        channel: 'telegram',
        extra: { telegram_chat_id: chatId },
        notifyTelegram: false,
      });
      if (!res.ok) {
        await sendTelegramMessage(
          chatId,
          `❌ Xuất hàng thất bại (<code>${skuKey}</code> x${qty}):\n<code>${res.error || res.order?.error_message}</code>`
        );
        return NextResponse.json({ ok: true });
      }
      const itemsText = (res.order.delivered_items || [])
        .map((line, i) => `${i + 1}. <code>${line}</code>`)
        .join('\n');
      await sendTelegramMessage(
        chatId,
        [
          `✅ <b>ĐÃ XUẤT HÀNG THÀNH CÔNG</b>`,
          `• Mã đơn: <code>${res.order.external_order_id}</code>`,
          `• Sản phẩm: <b>${res.product?.name || skuKey}</b> x${qty}`,
          `• Nguồn: <code>${res.order.supplier_type}</code>`,
          ``,
          itemsText,
        ].join('\n')
      );
      return NextResponse.json({ ok: true });
    }

    // Coursera parse
    const courseraAccounts = parseCourseraSheetAccounts(text);
    if (courseraAccounts.length > 0) {
      try {
        const scriptUrl = settings?.COURSERA_SHEET_SCRIPT_URL || process.env.COURSERA_SHEET_SCRIPT_URL;
        if (!scriptUrl) {
          throw new Error('Chưa cấu hình COURSERA_SHEET_SCRIPT_URL');
        }
        await sendTelegramMessage(chatId, `⏳ Đang thêm ${courseraAccounts.length} tài khoản Coursera vào Sheet...`);
        const sheetData = courseraAccounts.map(a => [a.email, a.password, a.courseCode]);
        await pushToGoogleSheet(scriptUrl, '', sheetData);

        const successLines = [
          `<b>✅ ĐÃ THÊM ${courseraAccounts.length} TÀI KHOẢN COURSERA VÀO SHEET</b>`,
          '',
          ...courseraAccounts.map((a, i) => `${i + 1}. <code>${a.email}</code> | <code>${a.password}</code>${a.courseCode ? ` | Course: <code>${a.courseCode}</code>` : ''}`)
        ];
        await sendTelegramMessage(chatId, successLines.join('\n'));
      } catch (err) {
        await sendTelegramMessage(chatId, `❌ Lỗi khi thêm Coursera: ${err.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    // Default response if not recognized
    await sendTelegramMessage(
      chatId,
      `💡 <i>Vui lòng chọn một chức năng trên bàn phím menu bên dưới hoặc gõ /backup để nhận file sao lưu.</i>`
    );
    return NextResponse.json({ ok: true });

  } catch (err) {
    console.error('[Telegram Webhook Error]', err);
    return NextResponse.json({ ok: false, error: err.message });
  }
}
