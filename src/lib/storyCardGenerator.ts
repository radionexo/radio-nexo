// Generates a 1080x1920 (9:16) Instagram / WhatsApp Story PNG Card for Radio Nexo

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function generateAndShareStoryCard(opts: {
  title: string;
  artist: string;
  artworkUrl: string;
  djName?: string | null;
}): Promise<'shared' | 'downloaded' | 'error'> {
  try {
    const W = 1080;
    const H = 1920;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'error';

    // 1. Base obsidian background
    ctx.fillStyle = '#050608';
    ctx.fillRect(0, 0, W, H);

    // Load artwork (fallback to official cover if external CORS blocks canvas)
    let coverImg = opts.artworkUrl ? await loadImage(opts.artworkUrl) : null;
    if (!coverImg) {
      coverImg = await loadImage('/cover_default.webp');
    }
    const logoImg = await loadImage('/logo_nexo_radio.png');

    // 2. Blurred ambient backdrop from artwork
    if (coverImg) {
      ctx.save();
      ctx.filter = 'blur(90px) saturate(160%) brightness(0.42)';
      ctx.drawImage(coverImg, -160, -160, W + 320, H + 320);
      ctx.restore();
    }

    // Golden & obsidian vignette gradient
    const bgGrad = ctx.createRadialGradient(W / 2, H * 0.42, 120, W / 2, H * 0.42, 980);
    bgGrad.addColorStop(0, 'rgba(229, 180, 95, 0.16)');
    bgGrad.addColorStop(0.55, 'rgba(5, 6, 8, 0.72)');
    bgGrad.addColorStop(1, 'rgba(5, 6, 8, 0.96)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // 3. Top Radio Nexo Logo
    if (logoImg) {
      const logoH = 110;
      const logoW = (logoImg.width / Math.max(1, logoImg.height)) * logoH;
      ctx.drawImage(logoImg, (W - logoW) / 2, 160, logoW, logoH);
    }

    // 4. Emerald LIVE Pill
    const pillText = opts.djName ? `●  AL AIRE · 🎧 ${opts.djName.toUpperCase()}` : '●  EN VIVO · SEÑAL HD';
    ctx.font = '800 30px system-ui, -apple-system, sans-serif';
    const pillW = Math.min(820, ctx.measureText(pillText).width + 96);
    const pillX = (W - pillW) / 2;
    const pillY = 330;
    drawRoundedRect(ctx, pillX, pillY, pillW, 74, 37);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
    ctx.stroke();

    ctx.fillStyle = '#6ee7b7';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, W / 2, pillY + 38);

    // 5. Center HD Album Artwork Card with Golden Bezel
    const artSize = 680;
    const artX = (W - artSize) / 2;
    const artY = 475;

    ctx.save();
    ctx.shadowColor = 'rgba(229, 180, 95, 0.35)';
    ctx.shadowBlur = 70;
    drawRoundedRect(ctx, artX - 6, artY - 6, artSize + 12, artSize + 12, 62);
    const rimGrad = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
    rimGrad.addColorStop(0, '#9e7027');
    rimGrad.addColorStop(0.5, '#f5cd82');
    rimGrad.addColorStop(1, '#7c5318');
    ctx.fillStyle = rimGrad;
    ctx.fill();
    ctx.restore();

    if (coverImg) {
      ctx.save();
      drawRoundedRect(ctx, artX, artY, artSize, artSize, 56);
      ctx.clip();
      ctx.drawImage(coverImg, artX, artY, artSize, artSize);
      ctx.restore();
    }

    // 6. Track Title & Artist Typography
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 62px system-ui, -apple-system, sans-serif';
    const titleStr = (opts.title || 'RADIO NEXO').slice(0, 34);
    ctx.fillText(titleStr, W / 2, 1265, W - 120);

    ctx.fillStyle = '#e5b45f';
    ctx.font = '600 40px system-ui, -apple-system, sans-serif';
    const artistStr = (opts.artist || 'Radio Nexo · En Vivo').slice(0, 44);
    ctx.fillText(artistStr, W / 2, 1345, W - 140);

    // 7. Decorative Audio Equalizer Bars
    const barCount = 17;
    const barGap = 24;
    const totalBarW = (barCount - 1) * barGap;
    const startX = (W - totalBarW) / 2;
    for (let i = 0; i < barCount; i++) {
      const h = 22 + Math.abs(Math.sin(i * 0.7)) * 58;
      ctx.fillStyle = i % 2 === 0 ? '#e5b45f' : 'rgba(229, 180, 95, 0.45)';
      drawRoundedRect(ctx, startX + i * barGap - 5, 1470 - h / 2, 10, h, 5);
      ctx.fill();
    }

    // 8. Bottom Call-To-Action Pill (radionexo.co)
    drawRoundedRect(ctx, (W - 560) / 2, 1620, 560, 110, 55);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(229, 180, 95, 0.4)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 38px system-ui, -apple-system, sans-serif';
    ctx.fillText('🎧  radionexo.co', W / 2, 1677);

    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '600 26px system-ui, -apple-system, sans-serif';
    ctx.fillText('MÁS QUE MÚSICA, SOMOS CONEXIÓN', W / 2, 1785);

    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png', 0.95)
    );
    if (!blob) return 'error';

    const file = new File([blob], 'radio-nexo-historia.png', { type: 'image/png' });

    // Try native Mobile Share Sheet (Instagram Stories / WhatsApp Status)
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        files: [file],
        title: 'RADIO NEXO · En Vivo',
        text: `🎧 Escuchando ${opts.title} en Radio Nexo · https://radionexo.co`,
      });
      return 'shared';
    }

    // Desktop fallback: instant PNG download
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'radio-nexo-historia.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return 'downloaded';
  } catch {
    return 'error';
  }
}
