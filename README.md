# BitPulse — MEXC Research Desk

BitPulse adalah meja riset pasar Spot MEXC. Aplikasi mengambil snapshot hingga 50 pasangan USDT ber-quote-volume 24 jam tertinggi, menampilkan data pasar, menghitung sinyal teknikal untuk pair terpilih, dan menjalankan backtest historis multi-timeframe. Aplikasi ini **bukan bot trading**: tidak memiliki login exchange, API key, endpoint privat, atau fungsi untuk membuat/mengubah/membatalkan order.

## Menjalankan Preview lokal

Diperlukan Node.js dengan dukungan `fetch` bawaan (Node 18 atau lebih baru). Tidak ada paket npm yang wajib dipasang.

```bash
node dev-server.js
```

Buka `http://localhost:3000`. Server statis bawaan Node melayani berkas antarmuka dan meneruskan `/api/mexc` ke handler yang sama dengan fungsi `/api/mexc` pada deployment. Pastikan mesin dapat mengakses internet untuk mengambil data publik MEXC.

## Pengujian otomatis

Jalankan tes tanpa dependensi tambahan dengan `node --test tests/*.test.js`. Tes mencakup prefix histori kosong, rentang tanpa data, gap internal, akhir histori yang tidak lengkap, batas halaman/request, warm-up multi-timeframe, batas proxy, timeout, respons MEXC 418/429, biaya/slippage per sisi, likuidasi akhir periode, metrik trade/streak rugi, dan P&L equity harian UTC.

## Cara kerja mesin

1. **Scanner** meminta `GET /api/mexc?kind=markets`. Proxy mengakses ticker 24 jam publik MEXC, memilih simbol berakhiran `USDT`, menormalisasi perubahan harga menjadi persen, mengurutkan menurut `quoteVolume`, lalu mengembalikan paling banyak 50 pair. Volume yang dipakai adalah quote volume USDT.
2. **Pemilihan pair** dari tabel mengisi pair pada form. Strategi tetap kosong sampai pengguna memilihnya. Modal, periode kalender 3 bulan hingga 5 tahun, fee, slippage, timeframe sinyal, dan timeframe konfirmasi divalidasi sebelum perhitungan dimulai.
3. **Data candle** diminta melalui `GET /api/mexc?kind=klines&symbol=...&interval=...&limit=500&startTime=...&endTime=...`. Handler hanya menerima interval yang diizinkan dan limit 1–500; URL upstream selalu host resmi MEXC. Setiap request dibatasi ke jendela waktu maksimal 500 candle. Candle yang berhasil diambil disimpan lokal di IndexedDB per pair/timeframe; halaman historis lengkap dilewati pada run berikutnya, sedangkan halaman paling baru disegarkan. Prefix kosong dicatat selama tujuh hari agar pencarian awal histori tidak mengulang request yang sama. Jika tanggal awal mendahului histori pair, candle MEXC pertama yang tersedia menjadi awal data; candle yang belum selesai dikeluarkan.
4. **Multi-timeframe** memiliki pilihan sinyal 1m, 5m, 15m, 30m, 1h, 4h, dan 1d. Default-nya 15m untuk sinyal dan 4h untuk konfirmasi. Konfirmasi harus sama atau lebih tinggi daripada timeframe sinyal. Untuk request Spot, label 1h diterjemahkan menjadi interval API `60m`.
5. **Strategi** tersedia sebagai EMA crossover, SMA crossover, atau RSI threshold reversal. EMA/SMA memberi sinyal entry/exit dari cross pada timeframe sinyal; entry hanya sah bila fast average berada di atas slow average pada candle konfirmasi terakhir yang telah selesai. RSI memberi sinyal entry ketika RSI sinyal melintasi naik di atas oversold, dan exit ketika turun melewati overbought; entry hanya sah ketika RSI konfirmasi di atas 50. Exit sinyal tidak memerlukan konfirmasi bullish.
6. **Eksekusi hipotetis backtest** terjadi pada open candle sinyal berikutnya setelah sinyal close terbentuk. Tidak ada pengisian pada close yang sama. Fee dan slippage input diterapkan pada tiap sisi transaksi. Posisi long memakai seluruh modal yang tersedia, tanpa leverage atau short; posisi yang masih terbuka ditutup secara hipotetis pada close candle terakhir.
7. **Pemeriksaan data** memvalidasi OHLC, alignment waktu, warm-up untuk sinyal dan konfirmasi, gap internal, serta candle lengkap terakhir. Backtest otomatis memulai dari candle sinyal pertama yang masih memiliki warm-up memadai pada kedua timeframe. Hasil menunjukkan periode yang diminta dan rentang aktual; prefix tanpa histori boleh dilewati, tetapi gap internal atau akhir data yang tidak lengkap menolak run. Tidak ada harga sintetis. Metrik meliputi return bersih, maximum drawdown, kurva equity, serta buy-and-hold pada periode dan model biaya yang sama.
8. **Analitik trade dan harian** merekam setiap round-trip beserta timestamp UTC dan harga fill masuk/keluar, P&L bersih setelah fee/slippage dua sisi, persentase return, durasi, dan alasan keluar. Posisi terbuka ditutup secara hipotetis pada close candle terakhir dan diberi alasan “Likuidasi akhir periode”. Ringkasan menghitung win rate, profit factor, expectancy (rata-rata net P&L per trade), rata-rata dan nilai terbesar menang/rugi, serta rentetan rugi maksimum dan saat ini. Tabel harian memakai tanggal UTC: P&L ekuitas adalah perubahan closing equity terhadap penutupan hari sebelumnya (hari pertama memakai modal awal), sehingga termasuk mark-to-market; kolom realized P&L dan jumlah trade menghitung trade yang tanggal keluarnya jatuh pada hari itu. Jurnal menampilkan maksimal 200 trade terbaru, sementara metrik tetap dihitung dari semua trade.
9. **Penyimpanan lokal** memakai `localStorage` untuk preferensi dan IndexedDB untuk candle serta metadata prefix kosong. Penyimpanan bersifat per browser/perangkat, bukan database server atau cache bersama; browser dapat membatasi atau menghapusnya. Jika IndexedDB tidak tersedia atau kuota habis, backtest tetap memakai MEXC tanpa cache.

## Interval dan batas histori
Dokumentasi Spot MEXC mencantumkan interval 1m, 5m, 15m, 30m, 60m, 4h, dan 1d; satu respons klines dibatasi 500 candle. Backtest menggunakan periode kalender 3 bulan, 6 bulan, 1 tahun, 3 tahun, atau 5 tahun dan mengambil halaman berurutan lewat jendela `startTime`/`endTime` berukuran maksimal 500 candle. Untuk menjaga beban request dan render, total data yang diproses dibatasi 200.000 candle dan request jaringan candle dibatasi 500 per run; halaman lokal yang lengkap tidak menghabiskan budget request. Opsi yang melampaui estimasi data dinonaktifkan. Bila MEXC hanya menyediakan histori mulai lebih baru dari tanggal diminta, awal pengujian digeser ke depan setelah warm-up indikator tersedia. Status hasil menampilkan rentang aktual; periode yang lebih pendek tidak disebut sebagai periode penuh. Gap setelah data mulai dan histori yang tidak mencapai candle lengkap terakhir tetap ditolak.

Cache IndexedDB diisi on-demand hanya untuk pair/timeframe yang dipakai, tanpa mengunduh 50 pair atau semua interval sekaligus. Candle tidak masuk ke repo Git atau deployment artifact. Cache bertahan untuk run berikutnya pada browser yang sama; cache tidak tersinkron antarperangkat dan dapat dihapus oleh pengguna atau browser saat ruang penyimpanan rendah. Metadata halaman kosong berlaku tujuh hari.

Request browser dan proxy dijadwalkan satu per satu dengan jeda konservatif 100 ms. Ini adalah pengamanan lokal per browser dan per proses serverless yang hangat, bukan kuota global lintas semua instance/pengguna. HTTP 429/418 menghentikan akuisisi, meneruskan `Retry-After`, dan mengaktifkan cooldown lokal; tidak ada retry cepat otomatis. Fungsi upstream memiliki timeout 8 detik agar selesai sebelum batas fungsi 10 detik pada konfigurasi Vercel.

## Berkas utama

- `index.html`, `styles.css`, `app.js`, `history-core.js`, `candle-store.js`, `backtest-report.js` — antarmuka responsif, validasi, indikator, pagination candle, penyimpanan IndexedDB on-demand, penentuan awal aktual/warm-up, mesin backtest, serta analytics report.
- `api/mexc.js` — proxy serverless GET-only untuk ticker dan candle Spot publik MEXC.
- `tests/*.test.js` — tes bawaan Node untuk helper histori dan batas/error proxy.
- `dev-server.js` — Preview lokal dengan static server dan pemanggilan handler proxy.
- `manus-routes.json` — daftar route halaman publik.
- `plan.md`, `TODO.md`, `research-notes.md` — keputusan desain, acceptance items, dan sumber dokumentasi.

## Vercel

Proyek tidak memerlukan database server, secret API, atau server khusus; histori hanya disimpan di IndexedDB browser. Fungsi berada di `api/mexc.js`; aset situs, termasuk modul `candle-store.js` dan `backtest-report.js`, dibangun ke `dist/` oleh `vercel.json`. Sambungkan repository melalui alur GitHub kanonis yang dikonfirmasi pemilik, kemudian pilih framework preset “Other” jika diminta dan tetapkan output directory `dist`. Deployment dan kuota gratis bergantung pada batas paket dan akun Vercel yang berlaku.

## Batasan interpretasi

Universe scanner adalah top-50 **saat ini**, bukan konstituen historis point-in-time, sehingga backtest berpotensi mengalami survivorship bias. Harga candle adalah data historis publik satu exchange; simulasi tidak memodelkan order book, ukuran minimum, dampak pasar, pajak, atau ketersediaan fill. Fee/slippage berasal dari asumsi pengguna dan bukan tarif terverifikasi. Hasil backtest bukan prediksi maupun rekomendasi finansial.

## Sumber data teknis

- [MEXC Spot Kline/Candlestick Data](https://www.mexc.com/api-docs/spot-v3/market-data-endpoints/klinecandlestick-data)
- [MEXC Spot public API definitions](https://www.mexc.com/api-docs/spot-v3/public-api-definitions)
- [MEXC Spot API rate limits and HTTP return codes](https://www.mexc.com/api-docs/spot-v3/introduction)
- [MEXC Spot API error codes](https://www.mexc.com/api-docs/spot-v3/error-code)
