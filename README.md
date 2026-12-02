# BitPulse — MEXC Research Desk

BitPulse adalah meja riset pasar Spot MEXC. Aplikasi mengambil snapshot hingga 50 pasangan USDT ber-quote-volume 24 jam tertinggi, menampilkan data pasar, menghitung sinyal teknikal untuk pair terpilih, dan menjalankan backtest historis multi-timeframe. Aplikasi ini **bukan bot trading**: tidak memiliki login exchange, API key, endpoint privat, atau fungsi untuk membuat/mengubah/membatalkan order.

## Menjalankan Preview lokal

Diperlukan Node.js dengan dukungan `fetch` bawaan (Node 18 atau lebih baru). Tidak ada paket npm yang wajib dipasang.

```bash
node dev-server.js
```

Buka `http://localhost:3000`. Server statis bawaan Node melayani berkas antarmuka dan meneruskan `/api/mexc` ke handler yang sama dengan fungsi `/api/mexc` pada deployment. Pastikan mesin dapat mengakses internet untuk mengambil data publik MEXC.

## Cara kerja mesin

1. **Scanner** meminta `GET /api/mexc?kind=markets`. Proxy mengakses ticker 24 jam publik MEXC, memilih simbol berakhiran `USDT`, menormalisasi perubahan harga menjadi persen, mengurutkan menurut `quoteVolume`, lalu mengembalikan paling banyak 50 pair. Volume yang dipakai adalah quote volume USDT.
2. **Pemilihan pair** dari tabel mengisi pair pada form. Strategi tetap kosong sampai pengguna memilihnya. Modal, periode kalender 3 bulan hingga 5 tahun, fee, slippage, timeframe sinyal, dan timeframe konfirmasi divalidasi sebelum perhitungan dimulai.
3. **Data candle** diminta melalui `GET /api/mexc?kind=klines&symbol=...&interval=...&limit=500`. Handler hanya menerima interval yang diizinkan dan limit 1–500; URL upstream selalu host resmi MEXC. Candle yang belum selesai dikeluarkan sebelum dipakai.
4. **Multi-timeframe** memiliki pilihan sinyal 1m, 5m, 15m, 30m, 1h, 4h, dan 1d. Default-nya 15m untuk sinyal dan 4h untuk konfirmasi. Konfirmasi harus sama atau lebih tinggi daripada timeframe sinyal. Untuk request Spot, label 1h diterjemahkan menjadi interval API `60m`.
5. **Strategi** tersedia sebagai EMA crossover, SMA crossover, atau RSI threshold reversal. EMA/SMA memberi sinyal entry/exit dari cross pada timeframe sinyal; entry hanya sah bila fast average berada di atas slow average pada candle konfirmasi terakhir yang telah selesai. RSI memberi sinyal entry ketika RSI sinyal melintasi naik di atas oversold, dan exit ketika turun melewati overbought; entry hanya sah ketika RSI konfirmasi di atas 50. Exit sinyal tidak memerlukan konfirmasi bullish.
6. **Eksekusi hipotetis backtest** terjadi pada open candle sinyal berikutnya setelah sinyal close terbentuk. Tidak ada pengisian pada close yang sama. Fee dan slippage input diterapkan pada tiap sisi transaksi. Posisi long memakai seluruh modal yang tersedia, tanpa leverage atau short; posisi yang masih terbuka ditutup secara hipotetis pada close candle terakhir.
7. **Pemeriksaan data** memvalidasi OHLC, alignment waktu, histori warm-up, dan gap pada rentang yang dibutuhkan. Bila data penting hilang atau tidak lengkap, hasil ditolak alih-alih mengisi harga secara sintetis. Metrik meliputi return bersih, maximum drawdown, trade round-trip, kurva equity, serta buy-and-hold pada periode dan model biaya yang sama.
8. **Preferensi** numerik dan timeframe disimpan di `localStorage` browser. Tidak ada database atau akun pengguna.

## Interval dan batas histori
Dokumentasi Spot MEXC mencantumkan interval 1m, 5m, 15m, 30m, 60m, 4h, dan 1d; satu respons klines dibatasi 500 candle. Backtest menggunakan periode kalender 3 bulan, 6 bulan, 1 tahun, 3 tahun, atau 5 tahun dan mengambil halaman berurutan lewat `startTime`/`endTime`. Untuk menjaga beban request dan render, total data yang diambil dibatasi 200.000 candle per run; opsi yang melampaui batas dinonaktifkan untuk kombinasi timeframe terpilih. Coverage diperiksa penuh dan tidak ada fallback pemendekan periode. Histori dapat berbeda menurut pair/timeframe: misalnya data 15m untuk BTC tidak tersedia di awal rentang lima tahun pada uji terdahulu, sedangkan 4h/1d lebih memungkinkan. Gunakan timeframe yang datanya tersedia dan periksa status coverage yang ditampilkan aplikasi.

## Berkas utama

- `index.html`, `styles.css`, `app.js` — antarmuka responsif, kontrol timeframe, validasi, indikator, sinyal, backtest, dan visualisasi.
- `api/mexc.js` — proxy serverless GET-only untuk ticker dan candle Spot publik MEXC.
- `dev-server.js` — Preview lokal dengan static server dan pemanggilan handler proxy.
- `manus-routes.json` — daftar route halaman publik.
- `plan.md`, `TODO.md`, `research-notes.md` — keputusan desain, acceptance items, dan sumber dokumentasi.

## Vercel

Proyek tidak memerlukan database, secret API, atau server khusus. Fungsi berada di `api/mexc.js`; aset situs dapat dibangun ke `dist/` memakai perintah build yang tersimpan pada konfigurasi proyek WebDev. Sambungkan repository melalui alur GitHub kanonis yang dikonfirmasi pemilik, kemudian pilih framework preset “Other” jika diminta dan tetapkan output directory `dist`. Deployment dan kuota gratis bergantung pada batas paket dan akun Vercel yang berlaku.

## Batasan interpretasi

Universe scanner adalah top-50 **saat ini**, bukan konstituen historis point-in-time, sehingga backtest berpotensi mengalami survivorship bias. Harga candle adalah data historis publik satu exchange; simulasi tidak memodelkan order book, ukuran minimum, dampak pasar, pajak, atau ketersediaan fill. Fee/slippage berasal dari asumsi pengguna dan bukan tarif terverifikasi. Hasil backtest bukan prediksi maupun rekomendasi finansial.

## Sumber data teknis

- [MEXC Spot Kline/Candlestick Data](https://www.mexc.com/api-docs/spot-v3/market-data-endpoints/klinecandlestick-data)
- [MEXC Spot public API definitions](https://www.mexc.com/api-docs/spot-v3/public-api-definitions)
