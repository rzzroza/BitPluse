# Rencana BitPulse — MEXC Multi-Timeframe Research Desk

## Ringkasan keputusan

BitPulse adalah meja riset satu halaman untuk scanner Spot MEXC dan backtest candle historis multi-timeframe. Strategi tidak dipilih saat halaman dibuka. Default timeframe adalah sinyal 15m dan konfirmasi 4h; keduanya dapat diubah di UI, dengan konfirmasi sama atau lebih tinggi daripada timeframe sinyal. Tidak ada database server, credential exchange, koneksi akun, atau order. Candle yang diminta disimpan on-demand di IndexedDB browser per pair/timeframe agar run berikutnya memakai histori lokal tanpa mengunduh universe penuh.

## Keputusan produk dan data

- Scanner menampilkan maksimal 50 pasangan USDT berdasarkan `quoteVolume` ticker Spot 24 jam. Daftar tersebut adalah snapshot universe saat ini, bukan keanggotaan historis.
- Pilihan timeframe API Spot: 1m, 5m, 15m, 30m, 60m (ditampilkan 1h), 4h, dan 1d. MEXC membatasi satu respons klines menjadi 500 candle; rentang panjang diambil melalui halaman berurutan dengan `startTime` dan `endTime` dalam milidetik.
- Rentang uji dapat dipilih hingga 5 tahun. Jumlah candle dihitung dari durasi kalender dan timeframe, termasuk warm-up indikator. Batas pemrosesan per run mencegah pengambilan jutaan candle pada timeframe rendah. Kelayakan opsi ditentukan oleh jumlah candle, lalu cakupan aktual diverifikasi terhadap data MEXC.
- Data MEXC tidak tersedia dengan kedalaman yang sama pada semua pair/timeframe. Bila awal rentang diminta masih berupa prefix tanpa candle tetapi histori muncul kemudian, akuisisi mengambil candle yang tersedia dan memulai pengujian setelah warm-up sinyal serta konfirmasi cukup; UI membedakan periode diminta dari periode aktual. Bila seluruh rentang kosong, warm-up tidak cukup, terjadi gap setelah data mulai, OHLC invalid, atau histori tidak mencapai candle lengkap terakhir, run ditolak; jangan mengisi candle secara sintetis.
- Single adalah satu indikator per run; seluruh 15 indikator yang diminta memiliki formula, default parameter, validasi, warm-up, state bullish, entry, dan exit berbasis candle OHLCV. SMA crossover lama tetap sebagai opsi tambahan. Double dan Triple hanya ditampilkan nonaktif untuk pengembangan berikutnya dan belum menggabungkan aturan.
- Konfirmasi menggunakan kondisi bullish indikator yang sama pada candle timeframe konfirmasi terakhir yang telah ditutup pada waktu sinyal; candle yang masih berjalan tidak digunakan. Exit mengikuti aturan timeframe sinyal tanpa menunggu konfirmasi bullish.
- Divergence RSI memakai pivot kanan yang telah selesai; cloud Ichimoku disejajarkan tanpa nilai masa depan. VWAP/VPVR dinyatakan sebagai aproksimasi candle OHLCV, bukan transaksi per harga. ATR dipakai untuk trailing stop/volatilitas dan bukan arah tanpa breakout eksplisit.
- Sinyal dari close diisi secara hipotetis pada open candle sinyal berikutnya. Long-only, tanpa leverage/short; fee/slippage pengguna diterapkan pada dua sisi, posisi terbuka dilikuidasi pada akhir jendela.
- Hasil mencakup return bersih, drawdown, trade selesai, equity, sumber dan waktu fetch serta buy-and-hold pada rentang/biaya yang sama. Data gap/OHLC invalid menolak hasil; tidak ada candle buatan. Grafik diringkas untuk render, sedangkan metrik tetap memakai seluruh seri.

## Serving dan struktur proyek

- `index.html`, `styles.css`, `app.js`: UI Vanilla, pemilihan pair/timeframe/periode, status sinyal, validasi, progres akuisisi candle, dan visualisasi hasil.
- `indicator-core.js`: metadata strategi, default/validasi parameter, warm-up, state bullish, dan kalkulasi entry/exit OHLCV untuk indikator Single.
- `backtest-engine.js`, `backtest-report.js`: konfirmasi candle selesai, fill posisi, biaya/slippage, ledger, analytics trade, dan performa harian.
- `history-core.js`, `candle-store.js`: pagination/cakupan yang dapat diuji dan cache candle IndexedDB dengan jendela halaman, refresh tail, serta fallback aman bila storage tidak tersedia.
- `api/mexc.js`: Node/Vercel GET-only whitelist proxy untuk ticker publik dan klines; interval, rentang, limit, dan simbol diverifikasi sebelum memanggil `https://api.mexc.com`.
- `dev-server.js`: static HTTP server Node port 3000 yang memanggil handler API bersama di Preview.
- `manus-routes.json`: manifest route halaman `/`; `README.md`: instruksi operator dan batasan mesin.
- `TODO.md`: status outcome dan syarat yang belum selesai.
- `vercel.json`: build aset statis ke `dist/` dan pertahankan fungsi serverless `api/mexc.js`.

Build statis melayani UI; endpoint MEXC harus dijalankan sebagai fungsi server-side same-origin. Publikasi statis Manus dengan `features.server:false` tidak menyediakan fungsi tersebut dan mengembalikan HTTP 500 untuk `/api/mexc`; MEXC tidak memberikan header CORS pada pemeriksaan browser, sehingga client-side direct fetch bukan fallback yang andal. Auto-publish tetap nonaktif.

## Risiko dan batas

Maksimum 500 candle berlaku per request, bukan keseluruhan histori; pagination dapat mengambil rentang hingga lima tahun selama jumlah candle di bawah batas per-run dan MEXC benar-benar menyediakan datanya. 5 tahun pada 15m berarti sekitar 175 ribu candle dan ratusan halaman; 5 tahun pada 4h sekitar 11 ribu candle, sedangkan 1d sekitar 1.8 ribu. Timeframe 1m/5m memiliki batas rentang lebih rendah karena jumlah data dan request jauh lebih besar. Histori yang lengkap disimpan di IndexedDB lokal dan halaman terakhir disegarkan pada run berikutnya; prefix kosong dicache tujuh hari. Cache tidak dibagikan antarperangkat, tidak dimasukkan ke Git, dan dapat dihapus/di-evict browser. Request jaringan dibatasi dan dijadwalkan konservatif; HTTP 429/418 menghentikan akuisisi dan memakai `Retry-After` alih-alih mengulang cepat. Pasangan baru dapat memulai lebih belakangan selama warm-up cukup; gap internal dan cakupan yang tidak mencapai akhir tetap ditolak.

Universe top-50 saat ini menimbulkan survivorship bias. Backtest tidak memodelkan order book, market impact, pajak, minimum notional, ataupun ketersediaan fill; bukan prediksi atau sistem transaksi. Batas paket gratis deployment dan layanan eksternal tetap berlaku.

## Desain dan identitas

Quant research desk editorial dengan palet ivory `#F3F1E9`, sidebar tinta gelap `#17211F`, hijau data, merah risiko, tabel sebagai fokus, tipografi sans untuk UI, serif untuk judul, serta monospace untuk angka. Bahasa antarmuka ringkas dan faktual, tanpa filler tutorial atau instruksi pemula. Responsif, keyboard-operable, status diumumkan melalui live region, dan chart punya deskripsi tekstual. Tidak ada ilustrasi dekoratif yang mengganggu analisis.
