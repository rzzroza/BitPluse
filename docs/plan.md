# Rencana dan arsitektur BitPulse

## Produk

BitPulse adalah meja riset MEXC baca-saja. Mode Spot yang dituju adalah Long saja atau Long+Short teoritis; Short Spot tidak memodelkan borrow maupun biaya pinjaman. Futures USDT perpetual menyediakan Auto Long+Short, Long saja, dan Short saja. Tiap backtest memakai satu timeframe sinyal yang dipilih dari 15m, 1h, 4h, atau 1d, tanpa konfirmasi multi-timeframe, dan rentang uji mingguan, bulanan, atau tahunan. Backtest dan histori candle tetap dipertahankan. Sinyal dibentuk dari candle yang telah selesai dan fill hipotesis terjadi pada open candle berikutnya. Tidak ada funding pada model. Aplikasi tidak menyimpan kredensial exchange dan tidak mengirim order.

## Strategi

Single memilih satu indikator; Double dan Triple menggabungkan masing-masing dua atau tiga status bullish menggunakan AND/OR. Warm-up komposit mengikuti komponen dengan kebutuhan data terpanjang. Sinyal dihitung hanya dari timeframe yang dipilih dan candle yang telah selesai pada waktu keputusan; tidak ada konfirmasi multi-timeframe. Tidak ada klaim bahwa formula, popularitas, atau kombinasi indikator menjamin profit.

Katalog mencakup 15 indikator inti, 10 Single tambahan, 22 strategi Double tren/MA, dan SMA crossover lama. Funding+OI dan MVRV dinonaktifkan sampai tersedia histori point-in-time yang memadai. Model backtest tidak menggunakan funding. Fee dan slippage tetap merupakan asumsi per sisi; model Futures juga mempertahankan leverage 1–5×, margin isolated, dan estimasi likuidasi, yang bukan replika presisi aturan bursa. Short Spot bersifat teoritis tanpa borrow/biaya pinjaman. Timeframe dan periode aktual dijelaskan pada UI/laporan.

## Struktur dan kontrak teknis

- `index.html`, `trading.html`: halaman publik, route `/` dan `/trading`.
- `src/`: CSS, browser UI, indikator, runtime komposit, backtest Spot/Futures, pagination histori, dan cache lokal.
- `api/mexc.js`: proxy serverless same-origin untuk data publik MEXC; tidak menerima operasi privat/order.
- `scripts/build.js`: menyalin halaman dan aset yang dirujuk ke `dist/`, mempertahankan nama URL publik walau sumbernya berada di `src/`.
- `dev-server.js`: preview lokal dengan route halaman serta proxy yang sama.
- `tests/`: kontrak indikator, prefix-invariance, biaya, kausalitas, UI, route/API dan batas request.
- `docs/`: brand spec, arsitektur ini, metodologi AI Backtest, dan sintesis indikator.

`vercel.json` mempertahankan fungsi API, rewrite `/trading`, CSP same-origin, dan security headers yang telah disetujui. Aturan firewall project dikelola di Vercel, bukan di repo; perubahan ini tidak mengubahnya.

## Kualitas dan batas metodologi

Semua strategi baru harus memiliki tes formula hitung tangan bila relevan, warm-up/boundary, data malformed atau kurang, prefix-invariance, dan tanpa-lookahead. Validasi perlu membedakan Spot dan perpetual, memasukkan biaya realistis, membandingkan benchmark, serta mencatat periode aktual. Uji historis tidak menjamin hasil masa depan; data point-in-time dan survivorship tetap menjadi batas penting.

Animasi menggunakan CSS lokal untuk status loading, mengikuti `prefers-reduced-motion`, dan tidak menambah dependensi eksternal atau mengubah CSP.

## Perintah verifikasi

```bash
npm test
npm run format:check
npm run build
node dev-server.js
```

Build menjalankan tes sebelum menghasilkan artefak statis. Preview harus mempertahankan `/`, `/trading`, `/api/mexc`, dan URL aset publik.
