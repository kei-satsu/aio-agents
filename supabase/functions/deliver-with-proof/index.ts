import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function escapeTelegramHtml(value: unknown): string {
  return String(value ?? 'N/A')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function createSignatureSvg(signatureData: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(signatureData);
  } catch {
    throw new Error('The signature data is invalid.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('The signature data is invalid.');
  }

  const { width, height, strokes } = parsed as {
    width?: unknown;
    height?: unknown;
    strokes?: unknown;
  };
  if (
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    width <= 0 ||
    width > 5000 ||
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height <= 0 ||
    height > 5000 ||
    !Array.isArray(strokes) ||
    strokes.length === 0 ||
    strokes.length > 100
  ) {
    throw new Error('The signature data is invalid.');
  }

  let pointCount = 0;
  const svgStrokes = strokes.map((stroke: unknown) => {
    if (!Array.isArray(stroke) || stroke.length === 0) {
      throw new Error('The signature data is invalid.');
    }
    pointCount += stroke.length;
    if (pointCount > 5000) throw new Error('The signature contains too many points.');

    const points = stroke.map((point: unknown) => {
      if (typeof point !== 'object' || point === null || Array.isArray(point)) {
        throw new Error('The signature data is invalid.');
      }
      const { x, y } = point as { x?: unknown; y?: unknown };
      if (
        typeof x !== 'number' ||
        !Number.isFinite(x) ||
        x < 0 ||
        x > width ||
        typeof y !== 'number' ||
        !Number.isFinite(y) ||
        y < 0 ||
        y > height
      ) {
        throw new Error('The signature data is invalid.');
      }
      return { x: x.toFixed(2), y: y.toFixed(2) };
    });

    if (points.length === 1) {
      return `<circle cx="${points[0].x}" cy="${points[0].y}" r="1.5" fill="#000000"/>`;
    }
    const path = points
      .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`)
      .join(' ');
    return `<path d="${path}"/>`;
  });

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '<rect width="100%" height="100%" fill="#ffffff"/>',
    `<g fill="none" stroke="#000000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${svgStrokes.join('')}</g>`,
    '</svg>',
  ].join('');
  if (svg.length === 0 || svg.length > 1_000_000) {
    throw new Error('The signature file must be smaller than 1 MB.');
  }
  return svg;
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  const authorization = request.headers.get('Authorization');
  if (!authorization) {
    return jsonResponse({ error: 'Authentication is required.' }, 401);
  }
  const jwt = authorization.replace(/^Bearer\s+/i, '');
  if (!jwt || jwt === authorization) {
    return jsonResponse({ error: 'A valid bearer token is required.' }, 401);
  }

  let orderId: string;
  let proofPhoto: File | null;
  let proofType: 'photo' | 'signature' = 'photo';
  let signatureData: string | null = null;
  let signatureSvg: string | null = null;
  let remark = '';
  if (request.headers.get('content-type')?.toLowerCase().includes('multipart/form-data')) {
    let body: FormData;
    try {
      body = await request.formData();
    } catch {
      return jsonResponse({ error: 'Request body must contain a valid delivery proof.' }, 400);
    }

    const formOrderId = body.get('orderId');
    const uploadedPhoto = body.get('proof');
    const proofTypeValue = body.get('proofType');
    const signatureValue = body.get('signature');
    const remarkValue = body.get('remark');
    if (remarkValue !== null && typeof remarkValue !== 'string') {
      return jsonResponse({ error: 'Remark must be plain text.' }, 400);
    }
    orderId = typeof formOrderId === 'string' ? formOrderId : '';
    if (proofTypeValue !== null && proofTypeValue !== 'photo' && proofTypeValue !== 'signature') {
      return jsonResponse({ error: 'Proof type must be photo or signature.' }, 400);
    }
    proofType = proofTypeValue === 'signature' ? 'signature' : 'photo';
    if (proofType === 'signature') {
      if (typeof signatureValue !== 'string' || signatureValue.length > 500_000) {
        return jsonResponse({ error: 'A valid signature is required.' }, 400);
      }
      signatureData = signatureValue;
      proofPhoto = null;
    } else {
      proofPhoto = uploadedPhoto instanceof File ? uploadedPhoto : null;
    }
    remark = typeof remarkValue === 'string' ? remarkValue.trim() : '';
  } else {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Request body must be valid JSON or multipart form data.' }, 400);
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return jsonResponse({ error: 'A valid order ID and delivery proof are required.' }, 400);
    }

    const {
      orderId: legacyOrderId,
      proofBase64,
      remark: legacyRemark,
    } = body as {
        orderId?: unknown;
        proofBase64?: unknown;
        remark?: unknown;
      };
    if (
      (typeof legacyOrderId !== 'string' && typeof legacyOrderId !== 'number') ||
      typeof proofBase64 !== 'string' ||
      proofBase64.length === 0 ||
      proofBase64.length > 12_000_000
    ) {
      return jsonResponse({ error: 'A valid order ID and proof photo are required.' }, 400);
    }
    if (legacyRemark !== undefined && typeof legacyRemark !== 'string') {
      return jsonResponse({ error: 'Remark must be plain text.' }, 400);
    }

    let photoBytes: Uint8Array;
    try {
      const binary = atob(proofBase64);
      photoBytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    } catch {
      return jsonResponse({ error: 'The proof photo is not valid base64 data.' }, 400);
    }
    if (photoBytes.length === 0 || photoBytes.length > 9_000_000) {
      return jsonResponse({ error: 'The proof photo must be smaller than 9 MB.' }, 413);
    }

    orderId = String(legacyOrderId);
    proofPhoto = new File([photoBytes], 'delivery-proof.jpg', { type: 'image/jpeg' });
    remark = typeof legacyRemark === 'string' ? legacyRemark.trim() : '';
  }

  if (remark.length > 1000) {
    return jsonResponse({ error: 'Remark must be 1000 characters or fewer.' }, 400);
  }
  if (proofPhoto && proofPhoto.size > 9_000_000) {
    return jsonResponse({ error: 'The proof photo must be smaller than 9 MB.' }, 413);
  }
  if (
    !orderId.trim() ||
    (proofType === 'photo' &&
      (!proofPhoto || proofPhoto.size === 0 || proofPhoto.type !== 'image/jpeg')) ||
    (proofType === 'signature' && !signatureData)
  ) {
    return jsonResponse({ error: 'A valid order ID and delivery proof are required.' }, 400);
  }
  if (proofType === 'signature' && signatureData) {
    try {
      signatureSvg = createSignatureSvg(signatureData);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The signature data is invalid.';
      return jsonResponse({ error: message }, 400);
    }
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  if (!supabaseUrl || !supabaseAnonKey || !botToken) {
    console.error('Required delivery proof function environment variables are missing.');
    return jsonResponse({ error: 'Delivery proof service is not configured.' }, 500);
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error: userError } = await supabase.auth.getUser(jwt);
    if (userError || !user?.email) {
      return jsonResponse({ error: 'Your login has expired. Please sign in again.' }, 401);
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('rider_id')
      .eq('email', user.email)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.rider_id) {
      return jsonResponse({ error: 'Rider profile not found.' }, 403);
    }

    const { data: rider, error: riderError } = await supabase
      .from('riders')
      .select('name, branch')
      .eq('id', profile.rider_id)
      .maybeSingle();
    if (riderError) throw riderError;
    const riderName = rider?.name || user.email.split('@')[0];
    const isYangonRider = typeof rider?.branch === 'string' &&
      rider.branch.trim().toUpperCase() === 'YGN';
    const chatId = Deno.env.get(
      isYangonRider ? 'TELEGRAM_CHANNEL_YGN' : 'TELEGRAM_CHAT_ID',
    );
    if (!chatId) {
      console.error(
        `Delivery proof Telegram channel is not configured for the ${isYangonRider ? 'YGN' : 'default'} rider branch.`,
      );
      return jsonResponse({ error: 'Delivery proof channel is not configured.' }, 500);
    }

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('id, item_id, barcode, sender_name, receiver_name, receiver_address')
      .eq('id', orderId)
      .eq('deliver_rider_id', profile.rider_id)
      .eq('status', 'On Way')
      .eq('is_deleted', false)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order) {
      return jsonResponse({ error: 'Order is no longer available for delivery.' }, 409);
    }

    const caption = [
      `Rider: ${escapeTelegramHtml(riderName)}`,
      `Item ID: <code>${escapeTelegramHtml(order.item_id)}</code>`,
      `Barcode: <code>${escapeTelegramHtml(order.barcode)}</code>`,
      `Sender: ${escapeTelegramHtml(order.sender_name)}`,
      `Receiver: ${escapeTelegramHtml(order.receiver_name)}`,
      `Address: ${escapeTelegramHtml(order.receiver_address)}`,
    ].join('\n');
    const safeItemId = String(order.item_id ?? order.id).replace(/[^A-Za-z0-9._-]/g, '_');
    let proofFile = proofPhoto;
    if (proofType === 'signature') {
      if (!signatureSvg) throw new Error('A valid signature is required.');
      proofFile = new File([signatureSvg], `${safeItemId || order.id}.svg`, { type: 'image/svg+xml' });
    }
    if (!proofFile) throw new Error('A valid delivery proof is required.');

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    const telegramMethod = proofType === 'signature' ? 'sendDocument' : 'sendPhoto';
    form.append(proofType === 'signature' ? 'document' : 'photo', proofFile, proofFile.name);

    const telegramResponse = await fetch(`https://api.telegram.org/bot${botToken}/${telegramMethod}`, {
      method: 'POST',
      body: form,
    });
    const telegramBody = await telegramResponse.text();
    let telegramResult: { ok?: boolean; description?: string };
    try {
      telegramResult = JSON.parse(telegramBody);
    } catch {
      throw new Error(`Telegram returned an invalid response (HTTP ${telegramResponse.status}).`);
    }
    if (!telegramResponse.ok || !telegramResult.ok) {
      throw new Error(telegramResult.description ?? `Telegram request failed (HTTP ${telegramResponse.status}).`);
    }

    const { data: updatedOrder, error: updateError } = await supabase
      .from('orders')
      .update({
        status: 'Delivered',
        ...(remark ? { remark } : {}),
      })
      .eq('id', order.id)
      .eq('deliver_rider_id', profile.rider_id)
      .eq('status', 'On Way')
      .eq('is_deleted', false)
      .select('id')
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updatedOrder) {
      throw new Error('Proof was sent to Telegram, but the order status could not be updated.');
    }

    return jsonResponse({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected delivery proof error.';
    console.error('Delivery proof failed:', message);
    return jsonResponse({ error: message }, 500);
  }
});
