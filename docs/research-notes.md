# Catatan Riset Implementasi (2026-12-02)

- MEXC Spot API menyediakan REST dan WebSocket untuk market data dan trading; operasi privat perlu API Key + signed HMAC SHA256. Dokumentasi menyarankan IP whitelist serta pembatasan pasangan; key/secret jangan dibagikan. Rate limits tercantum 300 weight / 10 detik per IP dan 500 weight / 10 detik per UID.
  Sumber: https://www.mexc.com/api-docs/spot-v3/introduction
- Vercel Hobby gratis, tetapi memiliki kuota bulanan, serta Vercel Function maksimum 300 detik. Scheduled Cron bisa memakai Vercel Functions; bukan proses terus-menerus.
  Sumber: https://vercel.com/docs/plans/hobby
  Sumber: https://vercel.com/docs/cron-jobs
- Vercel terhubung ke repo Git; terdapat aturan berbeda untuk repo private pada akun/organisasi Hobby, khususnya repo milik organisasi.
  Sumber: https://vercel.com/docs/deployments/git
- Produk yang diminta: MEXC Spot, universe dinamis top-50 pair USDT berdasarkan volume, candle 1D, pengaturan modal dan asumsi strategi/backtest via UI. Belum ditentukan aturan sinyal spesifik serta cost model aktual.
- GitHub repo untuk kode bukan database yang cocok bagi konfigurasi mutable/API keys/trade state. Dengan target nol biaya, preferensi UI di browser bisa disimpan lokal; setelan lintas perangkat dan hasil job tersimpan butuh storage persisten terpisah.

## Catatan riset multi-timeframe (2026-12-02)

Dokumentasi resmi Spot MEXC untuk `GET /api/v3/klines` mencantumkan parameter `interval`, `startTime`, `endTime`, dan `limit`; batas limit maksimum 500 candle per respons. Respons menyediakan open time, OHLC, volume dan close time: https://www.mexc.com/api-docs/spot-v3/market-data-endpoints/klinecandlestick-data

Enum interval resmi: `1m`, `5m`, `15m`, `30m`, `60m`, `4h`, `1d`, `1W`, `1M`; satu jam dikirim sebagai `60m`: https://www.mexc.com/api-docs/spot-v3/public-api-definitions

BitPulse menyediakan timeframe sinyal dan konfirmasi 1m–1d, default 15m/4h. Konfirmasi harus sama atau lebih tinggi dan hanya candle yang selesai sampai waktu sinyal yang dipakai. Saat ini backtest dibatasi 500 candle per interval; pagination historis via `startTime`/`endTime` belum diterapkan.

## Deployment Vercel — 2026-12-02
- Vercel Git deployment `dpl_G63Rd1NxCyHyuyYw7BCJe6thTvyL` gagal sebelum build pada langkah clone repo `rzzroza/BitPluse`, error `git_clone_failed` / `Cloning failed`. Repo publik dan dapat dibaca dari sandbox (`git ls-remote` berhasil); GitHub API melaporkan commit `main` ber-SHA 64 karakter.
- Workaround: deployment direct-source Vercel `dpl_HN9FPASG6tmQyjZNTDDGZ2CKJrrv`, source memasukkan fungsi GET `/api/mexc`, sementara build mengunduh arsip source publik `https://codeload.github.com/rzzroza/BitPluse/zip/refs/heads/main` untuk aset statis.
- Deployment production READY dengan alias `https://bitpulse-rzzrozas-projects.vercel.app`; perlindungan SSO project dinonaktifkan agar konten publik dapat diakses.
- Pemeriksaan langsung 2026-12-02: `GET /` → HTTP 200 HTML; `GET /api/mexc?kind=markets` → HTTP 200 dan 50 pasar; `GET /api/mexc?kind=klines&symbol=BTCUSDT&interval=1d&limit=2` → HTTP 200 dan 2 candle MEXC. Workaround mengabaikan parameter akses internal `_vercel_share` dalam handler.
