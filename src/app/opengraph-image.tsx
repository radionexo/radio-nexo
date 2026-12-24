import { ImageResponse } from 'next/og';

export const runtime = 'edge';
export const alt = 'RADIO NEXO — Emisora Online En Vivo 24/7 | Donde Todo Conecta';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'radial-gradient(circle at 50% 35%, #241b0c 0%, #090b10 58%, #050608 100%)',
          color: '#ffffff',
          fontFamily: 'sans-serif',
          position: 'relative',
          padding: '60px',
        }}
      >
        {/* Live Emerald Badge */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '12px 28px',
            borderRadius: '999px',
            background: 'rgba(16, 185, 129, 0.16)',
            border: '2px solid rgba(52, 211, 153, 0.55)',
            color: '#6ee7b7',
            fontSize: '22px',
            fontWeight: 800,
            letterSpacing: '0.18em',
            marginBottom: '34px',
          }}
        >
          ● EN VIVO 24/7 · SEÑAL HD
        </div>

        {/* Main Brand Title */}
        <div
          style={{
            display: 'flex',
            fontSize: '96px',
            fontWeight: 900,
            letterSpacing: '0.06em',
            lineHeight: 1,
          }}
        >
          <span>RADIO&nbsp;</span>
          <span style={{ color: '#e5b45f' }}>NEXO</span>
        </div>

        {/* Slogan */}
        <div
          style={{
            fontSize: '32px',
            color: '#e5b45f',
            fontWeight: 700,
            letterSpacing: '0.18em',
            marginTop: '18px',
            textTransform: 'uppercase',
          }}
        >
          MÁS QUE MÚSICA, SOMOS CONEXIÓN
        </div>

        {/* Genres & Features */}
        <div
          style={{
            fontSize: '24px',
            color: '#cbd5e1',
            marginTop: '28px',
            textAlign: 'center',
          }}
        >
          Reggaetón · Pop · Salsa · Electrónica · DJs en Directo · Chat y Pedidos
        </div>

        {/* Footer URL Pill */}
        <div
          style={{
            marginTop: '44px',
            padding: '14px 36px',
            borderRadius: '999px',
            background: 'linear-gradient(90deg, #d9a149, #f5cd82)',
            color: '#050608',
            fontSize: '26px',
            fontWeight: 900,
            letterSpacing: '0.04em',
          }}
        >
          🎧 Escucha gratis en radionexo.co
        </div>
      </div>
    ),
    { ...size }
  );
}
