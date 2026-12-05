# BitPulse — Riset Pasar MEXC

BitPulse menyediakan pemantauan hingga 50 pasangan Spot USDT dengan volume quote 24 jam tertinggi, serta backtest historis Spot dan Futures USDT Perpetual MEXC. Aplikasi ini hanya untuk riset: tidak memiliki login exchange, API key, endpoint privat, maupun fungsi untuk membuat, mengubah, atau membatalkan order. Halaman Perdagangan Riil merupakan penanda fitur yang belum dibangun.

## Halaman

- `index.html`: halaman Backtest; pilihan Spot dan Futures USDT Perpetual berada pada formulir yang sama.
- `trading.html` (rute `/trading`): halaman Perdagangan Riil yang secara tegas menyatakan fitur belum aktif dan tidak mengirim order.
- Futures menyediakan Auto (satu posisi aktif; sinyal berlawanan membalik Long↔Short pada open candle berikutnya; saat sinyal bentrok, Long diprioritaskan), Long saja, dan Short saja. Semua mode memakai satu pool modal; leverage 1–5×, fee/slippage asumsi, dan funding historis publik tetap dihitung. Simulasi isolated-margin dan likuidasi adalah perkiraan, bukan model bursa yang presisi; tidak ada eksekusi nyata.
- `ai-backtest.html` (rute `/ai-backtest`): menampilkan pencarian worker yang saat ini mencakup BTCUSDT Spot, timeframe 1d, serta laporan bahasa yang dijalankan terjadwal dari metrik publik. Optimizer menyesuaikan bobot sampling dari hasil train terdahulu; pencarian terbatas ini tidak membuktikan optimum universal.

## Menjalankan Preview lokal

Diperlukan Node.js 20 atau lebih baru. Prettier adalah dependensi pengembangan untuk pemeriksaan format; aplikasi browser tidak memiliki dependensi runtime npm.

```bash
node dev-server.js
```

Buka `http://localhost:3000`. Server statis bawaan Node melayani antarmuka dan meneruskan `/api/mexc` ke handler yang sama dengan fungsi `/api/mexc` pada deployment. Mesin harus dapat mengakses data publik MEXC.

## Pengujian otomatis

Jalankan seluruh tes:

```bash
npm run test
```

`npm run build` menjalankan tes lebih dahulu, lalu membangun `dist/`. Build gagal bila file statis yang dirujuk HTML hilang. GitHub Actions menjalankan pemeriksaan format, seluruh tes, dan build pada setiap pull request maupun push.

Tes juga mencakup parser candle futures, pendanaan, arah long/short, fee dan batas leverage. Tes meliputi sinyal semua strategi Single, parameter dan warm-up, validasi OHLCV, breakout Donchian, konfirmasi pivot kanan RSI divergence, reset anchor VWAP, invariansi prefix terhadap perubahan data masa depan, pemilihan candle konfirmasi yang telah selesai, fill pada open candle berikutnya, fee/slippage, pagination/cakupan histori, laporan analytics, dan batas/error proxy MEXC.

## Cara kerja mesin

1. **Daftar pasar** meminta `GET /api/mexc?kind=markets`. Proxy mengakses ticker 24 jam publik MEXC, memilih simbol berakhiran `USDT`, menormalisasi perubahan harga menjadi persen, mengurutkan menurut `quoteVolume`, lalu mengembalikan paling banyak 100 pasangan. Volume yang dipakai adalah quote volume USDT.
2. **Pemilihan pair dan strategi** mengisi parameter riset. **Single** menjalankan satu indikator; **Double** dan **Triple** menyusun dua atau tiga status bullish dengan AND/OR. Sinyal komposit masuk saat kondisi gabungan berubah menjadi bullish dan keluar saat berubah bearish. Katalog mencakup 15 indikator inti, 10 indikator Single tambahan, 22 opsi tren/MA Double, serta SMA crossover lama. Lima tambahan yang disetujui: EMA 9/21, CCI, Williams %R, Money Flow Index (MFI), dan Rate of Change (ROC). Funding+OI dan MVRV tetap nonaktif sampai tersedia data historis point-in-time. Kombinasi indikator, popularitas, atau formula tidak membuktikan profitabilitas.
3. **Aturan indikator Single** memakai candle OHLCV yang sudah tersedia:
   - **EMA 50/200:** entry ketika EMA50 menembus EMA200 ke atas dengan close di atas EMA200; exit pada crossover turun. Konfirmasi bullish: EMA50 > EMA200.
   - **Donchian 20/55:** entry ketika close menembus high tertinggi 20 candle sebelumnya; exit ketika close turun di bawah low terendah 55 candle sebelumnya. Candle pemicu tidak dimasukkan ke kanal.
   - **Supertrend 10 × 3:** entry pada pembalikan arah Supertrend dari bearish menjadi bullish; exit pada pembalikan sebaliknya. Band menggunakan ATR Wilder.
   - **MACD 12/26/9:** entry/exit saat histogram MACD melintasi nol ke atas/bawah; konfirmasi bullish ketika garis MACD di atas garis signal.
   - **RSI 14:** entry saat RSI menembus level oversold 30 ke atas atau bullish divergence terkonfirmasi; exit saat RSI menembus level overbought 70 ke bawah atau bearish divergence terkonfirmasi. Pivot divergence baru dapat memberi sinyal setelah candle kanan selesai. Konfirmasi bullish memakai RSI > 50.
   - **Bollinger Bands 20/2:** squeeze berarti bandwidth saat ini berada pada atau di bawah persentil ke-20 dari 120 bandwidth terdahulu. Entry saat close menembus upper band setelah squeeze dalam jendela 10 candle; exit saat close turun di bawah mid-band.
   - **Ichimoku 9/26/52:** entry saat close menembus cloud ke atas dengan Tenkan > Kijun; exit saat close di bawah cloud atau Tenkan < Kijun. Cloud disejajarkan sesuai displacement, bukan memakai nilai masa depan.
   - **VWAP / Anchored VWAP:** entry/exit pada crossover close terhadap VWAP dari typical price `(high+low+close)/3 × volume`; anchor adalah periode UTC yang dapat diatur dalam hari dan default-nya harian. Cross tidak dibandingkan melintasi reset anchor.
   - **ADX 14:** entry saat +DI menembus −DI ke atas dan ADX ≥ 20; exit saat DI bearish bersilang atau ADX < 20. ADX mengukur kekuatan, sedangkan arah berasal dari DI.
   - **ATR 14:** karena ATR mengukur volatilitas, bukan arah, entry eksplisit memakai close yang menembus high 20 candle sebelumnya. Status bullish dan exit menggunakan Chandelier stop: highest high 22 candle dikurangi 2 × ATR(14); exit ketika close berada di bawah stop.
   - **Volume Profile (VPVR):** rolling 100 candle, 24 bin harga, dan value area 70%; entry saat close menembus VAH dan exit di bawah POC. Volume candle ditempatkan ke satu bin berdasarkan typical price.
   - **Parabolic SAR:** entry saat close melintasi ke atas PSAR dan exit saat close melintasi ke bawah; step 0,02 dan akselerasi maksimum 0,2.
   - **Stochastic 14/3/3:** entry saat %K melintasi %D ke atas setelah %K sebelumnya ≤ 20; exit saat %K melintasi %D ke bawah.
   - **OBV:** OBV standar mengikuti arah perubahan close; entry/exit ketika OBV melintasi SMA(20) ke atas/bawah.
   - **Keltner Channel 20/10/2:** entry ketika close menembus upper channel EMA(20) + 2 × ATR(10); exit saat close turun di bawah EMA tengah.
   - **EMA 9/21:** entry dan exit pada crossover EMA 9 dan EMA 21; konfirmasi bullish saat EMA 9 berada di atas EMA 21.
   - **CCI (20):** mean-reversion memakai typical price; entry saat CCI menembus −100 ke atas dan exit saat menembus +100 ke atas.
   - **Williams %R (14):** entry saat %R kembali ke atas −80 dan exit saat menembus −20; konfirmasi memakai status bullish indikator.
   - **Money Flow Index (14):** oscillator berbobot volume dengan sinyal reversal pada zona 20/80; memerlukan volume candle valid.
   - **ROC (12):** momentum persentase; status bullish saat ROC positif dan sinyal saat melintasi nol.
4. **Konfirmasi multi-timeframe** Spot menyediakan timeframe sinyal dan konfirmasi 1m–1d; default 15m/4h. Futures menyediakan 15m, 1h, 4h, dan 1d; default sinyal 15m dan konfirmasi 4h. Timeframe konfirmasi harus sama atau lebih tinggi dan memakai status indikator/strategi yang sama. Hanya candle yang sudah selesai pada waktu keputusan digunakan. Spot long-only; Futures mendukung Auto Long/Short, Long saja, dan Short saja. Futures membebankan funding historis pada settlement saat posisi terbuka.
5. **Data candle** diminta melalui `GET /api/mexc?kind=klines&symbol=...&interval=...&limit=500&startTime=...&endTime=...`. Handler hanya menerima interval yang diizinkan dan limit 1–500; URL upstream selalu host resmi MEXC. Setiap request dibatasi ke jendela maksimal 500 candle. Candle yang berhasil diambil disimpan lokal di IndexedDB per pair/timeframe; halaman historis lengkap dilewati pada run berikutnya, sedangkan halaman paling baru disegarkan. Prefix kosong dicatat sementara agar pencarian awal histori tidak mengulang request yang sama. Jika tanggal awal mendahului histori pair, candle pertama yang tersedia dapat menjadi awal data; candle yang belum selesai dikeluarkan.
6. **Eksekusi hipotetis** terjadi pada open candle berikutnya setelah sinyal terbentuk pada close. Model Spot hanya Long, tanpa leverage atau Short; fee dan slippage diterapkan per sisi. Futures Auto saat flat membuka Long saat ada sinyal entry (Long diprioritaskan jika sinyal entry dan exit bersamaan), lalu membalik posisi Long↔Short saat sinyal berlawanan; hanya satu posisi dan satu pool modal yang dipakai. Mode Long-only dan Short-only juga tersedia. Margin isolated, leverage 1–5×, fee/slippage, serta funding historis dihitung bersama oleh engine. Model tidak mensimulasikan order nyata, order book, pembulatan ukuran kontrak, dampak pasar, atau kualitas fill.
7. **Pemeriksaan data dan warm-up** memvalidasi OHLC, alignment waktu, warm-up untuk indikator pada kedua timeframe, gap internal, dan candle lengkap terakhir. Backtest dimulai pada candle pertama yang masih memiliki warm-up memadai. Prefix tanpa histori dapat dilewati, tetapi gap internal atau akhir data tidak lengkap menolak run. Tidak ada harga sintetis.
8. **Laporan** mencakup return bersih, maximum drawdown, kurva ekuitas, benchmark BTC/USDT Spot yang dibeli satu kali lalu ditahan (bukan DCA), statistik trade, rentetan rugi, performa harian, dan jurnal transaksi. Benchmark memakai candle harian UTC lengkap yang selaras dengan rentang strategi; periode pembanding dapat sedikit lebih pendek bila awal/akhir strategi jatuh di tengah hari. Fee dan slippage diterapkan saat pembelian serta penilaian akhir. Jika data BTC atau request tersisa tidak memadai, metrik benchmark ditampilkan tidak tersedia dan tidak diganti dengan return pair strategi. Tiap round-trip mencatat timestamp UTC, harga fill, P&L setelah fee/slippage dua sisi, return, durasi, dan alasan keluar. P&L harian ekuitas mencakup mark-to-market; realized P&L dan jumlah transaksi menghitung trade yang ditutup pada hari tersebut. Jurnal menampilkan maksimal 200 trade terbaru, sedangkan metrik memakai seluruh ledger.
9. **Penyimpanan lokal** memakai `localStorage` untuk preferensi dan IndexedDB untuk candle serta metadata prefix kosong. Penyimpanan bersifat per browser/perangkat, bukan database server atau cache bersama; browser dapat membatasi atau menghapusnya. Jika IndexedDB tidak tersedia atau kuota habis, backtest tetap mencoba mengambil data dari MEXC.

## AI Backtest terjadwal

Pencarian strategi berjalan di repositori publik `rzzroza/bitpulse-ai-backtest-worker` melalui GitHub Actions. Worker mengambil candle BTCUSDT Spot 1d publik MEXC, mensyaratkan sedikitnya lima tahun histori lengkap, dan membatasi setiap batch hingga 8 permintaan data serta 16 percobaan strategi. Baseline Single mencakup indikator yang didukung sebelum tahap komposisi. Untuk memanfaatkan hasil terdahulu, sampling komponen strategi memakai agregat skor in-sample historis dengan penyusutan confidence, bobot minimum/maksimum, dan eksplorasi yang tetap berjalan. Hasil OOS hanya diagnostik, bukan objective pencarian.

Setelah snapshot tervalidasi terbit, workflow terpisah mengunduh model terbuka Qwen3-0.6B dari registry Ollama ([tag model sekitar 523 MB](https://ollama.com/library/qwen3:0.6b)) dan menjalankan inferensi CPU lokal pada GitHub-hosted runner. Model Qwen3 0.6B berlisensi Apache-2.0 dan mendukung lebih dari 100 bahasa menurut [kartu model resmi](https://huggingface.co/Qwen/Qwen3-0.6B). Tidak ada API inference berbayar atau data candle privat yang dikirim ke model; inputnya hanya metrik yang sudah dipublikasikan. Qwen memilih eksperimen lanjutan dari opsi terukur, sedangkan angka dan temuan laporan disusun deterministik dari metrik kandidat yang sama. Laporan disimpan di `public/ai-analysis.json`, lalu dibaca melalui `GET /api/ai-backtest-analysis`. Workflow dipicu otomatis setelah worker berhasil, dengan jadwal harian sebagai cadangan. [Runner standar repositori publik gratis](https://docs.github.com/en/actions/concepts/billing-and-usage) menurut kebijakan GitHub saat ini, tetapi proses tetap memiliki batas waktu/resource dan dapat gagal; jika gagal, halaman menampilkan laporan terakhir dan tanggal datanya. Hasil tetap terbatas pada periode historis dan bukan rekomendasi atau jaminan performa. Ollama mendukung keluaran JSON berdasarkan schema pada [API generation](https://docs.ollama.com/api/generate); skrip membatasi pilihan model dan memvalidasi setiap field sebelum publikasi.

Keberhasilan pemilihan strategi **tidak** berarti strategi terbaik untuk masa depan. Pemeringkatan memakai skor train; OOS yang dilihat berulang tetap rentan overfitting. Data futures, multi-aset, dan intraday belum termasuk worker aktif dan tidak boleh disimpulkan dari cakupan mesin backtest utama.

## Asumsi dan batas aproksimasi

Data VWAP dan VPVR yang tersedia adalah candle OHLCV, bukan transaksi individual beserta volume pada tiap harga. Karena itu VWAP menggunakan typical price candle sebagai input berbobot volume; VPVR mengalokasikan seluruh volume candle ke satu bin berdasarkan typical price. VPVR adalah estimasi distribusi volume, bukan profil transaksi tick-by-tick. RSI divergence memakai pivot high/low yang terkonfirmasi dan sengaja terlambat sampai candle kanan tersedia untuk mencegah lookahead. ATR berdiri sendiri bukan arah; trigger breakout dan Chandelier stop didefinisikan eksplisit.

Universe Spot adalah top-100 **saat ini**, bukan konstituen historis point-in-time, sehingga backtest berpotensi mengalami survivorship bias. Candle bersumber dari pasar publik satu exchange. Simulasi tidak memodelkan order book, ukuran minimum/pembulatan kontrak, dampak pasar, pajak, atau jaminan fill. Fee, slippage, dan MMR adalah asumsi pengguna, bukan tarif atau margin terverifikasi untuk setiap kontrak. Hasil backtest bukan prediksi maupun rekomendasi finansial.

## Interval dan batas histori

Dokumentasi Spot MEXC mencantumkan interval 1m, 5m, 15m, 30m, 60m, 4h, dan 1d; satu respons klines dibatasi 500 candle. Backtest memakai periode kalender 3 bulan, 6 bulan, 1 tahun, 3 tahun, atau 5 tahun melalui halaman berurutan dengan `startTime`/`endTime`. Untuk menjaga beban request dan render, total data strategi per run dibatasi 200.000 candle; maksimal 480 request disediakan untuk strategi dan hingga 20 request tambahan untuk benchmark BTC, dengan batas gabungan 500 request candle. Opsi yang melampaui estimasi data dinonaktifkan. Bila MEXC hanya menyediakan histori lebih baru dari tanggal diminta, awal pengujian digeser setelah warm-up indikator tersedia. Periode aktual ditampilkan; gap setelah data mulai dan histori yang tidak mencapai candle lengkap terakhir tetap ditolak.

Cache IndexedDB diisi on-demand hanya untuk pair/timeframe yang dipakai, tanpa mengunduh 50 pair atau semua interval sekaligus. Candle tidak masuk ke repo Git atau deployment artifact. Cache bertahan untuk run berikutnya pada browser yang sama, tidak tersinkron antarperangkat, dan dapat dihapus browser saat ruang penyimpanan rendah.

Request browser dan proxy dijadwalkan satu per satu dengan jeda konservatif 100 ms. Ini pengamanan lokal per browser dan per proses serverless yang hangat, bukan kuota global lintas instance/pengguna. Rule project-level Vercel Firewall yang disetujui membatasi 600 request per IP per 60 detik (fixed window) dan menolak request berlebih. Rule dikelola di dashboard Vercel, tidak di-version-control bersama repo, sehingga perlu diverifikasi lagi setelah perpindahan project atau perubahan owner. HTTP 429/418 menghentikan akuisisi, meneruskan `Retry-After`, dan mengaktifkan cooldown lokal; tidak ada retry cepat otomatis. Fungsi upstream memiliki timeout 8 detik agar selesai sebelum batas fungsi 10 detik pada konfigurasi Vercel.

## Berkas utama

- `index.html`, `trading.html` — halaman publik; URL aset tetap memakai nama root demi kompatibilitas.
- `src/` — CSS, UI browser, katalog indikator/ekstensi, runtime strategi, engine Spot/Futures, serta histori/cache.
- `api/mexc.js` — proxy serverless GET-only untuk ticker/candle Spot dan data publik kontrak/funding MEXC.
- `scripts/build.js`, `dev-server.js` — build statis dan preview lokal yang memetakan URL publik ke sumber `src/`.
- `tests/*.test.js` — regression tests Node untuk indikator, backtest, histori, report, dan batas/error proxy.
- `manus-routes.json`, `vercel.json` — manifest route dan konfigurasi build, route, header keamanan.
- `docs/` — arah brand, arsitektur, metodologi AI Backtest, dan riset indikator.

## Futures: batas model

Candle kontrak MEXC dibatasi 2.000 bar per permintaan upstream; aplikasi memakai hingga 20 permintaan candle per run. Funding dibatasi 1.000 entri per halaman dan paling banyak 10 halaman, lalu pengambilan berhenti setelah tersedia settlement sebelum awal periode yang diminta. Simulasi menolak coverage candle/funding yang tidak lengkap atau memiliki gap settlement melebihi siklus yang dilaporkan. Ambang likuidasi isolated-margin adalah estimasi berdasarkan entry, leverage, dan MMR tetap; tidak memuat tier risiko, maintenance margin dinamis, biaya likuidasi, pembulatan kuantitas, atau aturan close-out bursa. Candle OHLC juga tidak menentukan urutan harga intrabar. Fee/slippage adalah masukan pengguna, bukan tarif kontrak yang dijamin.

## Vercel

Aplikasi tidak memerlukan database server atau secret API. Histori disimpan di IndexedDB browser. Fungsi serverless berada di `api/mexc.js`; `npm run build` menjalankan tes sebelum membangun output statis berdasarkan aset yang dirujuk oleh kedua halaman, sehingga daftar salin manual tidak mudah tertinggal. Konfigurasi Vercel juga memasang CSP, perlindungan framing, nosniff, kebijakan referrer, dan pembatasan izin perangkat. Firewall project saat ini memiliki rule fixed-window 600 request per IP per 60 detik dengan penolakan request berlebih; pengaturan dashboard ini bukan bagian dari repo, jadi pastikan tetap aktif setelah perubahan project/owner. Fungsi serverless tidak menyediakan penghitung global lintas instance. Kuota gratis bergantung pada batas paket dan akun Vercel yang berlaku.

## Sumber data teknis

- [MEXC Spot Kline/Candlestick Data](https://www.mexc.com/api-docs/spot-v3/market-data-endpoints/klinecandlestick-data)
- [MEXC Spot public API definitions](https://www.mexc.com/api-docs/spot-v3/public-api-definitions)
- [MEXC Spot API rate limits and HTTP return codes](https://www.mexc.com/api-docs/spot-v3/introduction)
- [MEXC Spot API error codes](https://www.mexc.com/api-docs/spot-v3/error-code)
