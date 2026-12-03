# TODO / status rilis

## Selesai untuk perubahan ini

- [x] Pertahankan UI BitPulse, logo, warna ivory/tinta, layout responsif, label form, live region, dan batas CSP/firewall.
- [x] Selaraskan runtime indikator Spot dan Futures; Single, Double, Triple; validasi, parameter dan warm-up komposit.
- [x] Tambahkan 10 indikator Single dan 22 strategi Double. Funding+OI dan MVRV tetap fail-closed tanpa data historis point-in-time.
- [x] Sinkronkan konfirmasi multi-timeframe secara kausal; hanya candle yang selesai sebelum keputusan digunakan.
- [x] Betulkan akuntansi Futures untuk margin saat likuidasi dan interval settlement funding `(entry, exit]`.
- [x] Tambahkan asumsi biaya, slippage, leverage, funding, MMR/likuidasi dan batas model ke UI/laporan.
- [x] Tambahkan status loading/refresh yang aksesibel dan animasi CSS lokal dengan dukungan reduced-motion.
- [x] Pindahkan source browser ke `src/` dan dokumentasi proyek ke `docs/`; pertahankan route, URL aset dan API.
- [x] Tambahkan tes invariant prefix/no-lookahead, formula/boundary, komposit, dan kontrak Futures.

## Sebelum rilis

- [x] Jalankan `npm run format:check`, `npm test`, dan `npm run build` setelah seluruh perubahan.
- [x] Periksa hasil `dist/` dan smoke-test `/`, `/trading`, serta `/api/mexc` melalui preview lokal.
- [ ] Tinjau `git diff`, status working tree, atribusi commit, lalu push ke GitHub.
- [ ] Verifikasi deployment Vercel secara terpisah sebelum menyatakan deployment berhasil; jangan mengubah firewall tanpa alasan/izin.
