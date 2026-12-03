# AI Backtest — Catatan Metodologi dan Sumber

## Arsitektur biaya-rendah

Worker yang berjalan di repo publik memakai GitHub-hosted standard runner. Dokumentasi billing GitHub menyebut runner standar untuk repo publik gratis; penggunaan private runner memakai compute allowance bersama dan dapat ditagih jika terlampaui. Cache Actions terpisah dari compute, dibatasi 10 GB per repo secara default, dan entry yang tidak diakses selama lebih dari tujuh hari dapat dihapus. Implementasi tidak mengandalkan cache Actions untuk checkpoint penting: data/state disimpan pada repo privat, dengan batas ukuran dan request per siklus. Jadwal dipilih pada menit ke-17, bukan tepat di awal jam; jadwal GitHub dapat tertunda atau terlewat saat antrean padat. [1] [2] [3]

Repo kode BitPluse tetap terpisah. Snapshot publik yang kecil disimpan di repo worker publik dan dibaca melalui endpoint same-origin yang dapat di-cache; riwayat candle, cursor, dan detail percobaan disimpan di repo privat. Dengan demikian, siklus optimizer tidak membuat commit ke repo aplikasi atau membangun ulang deployment Vercel. Runner serial, budget request terbatas, dan kegagalan data/rate-limit harus menunda batch tanpa mengganti data yang hilang dengan estimasi.

## Formula dan kontrak indikator

Semua rumus dihitung kronologis hanya setelah candle selesai. Indikator, strategi, dan fill adalah lapisan terpisah: formula indikator tidak otomatis menjadi strategi. Tidak ada future shift, centered window, backfill, penggunaan candle yang masih berjalan, atau eksekusi pada harga sintetis. Warm-up, seed, smoothing, input, batas parameter, nilai undefined, dan keputusan fill harus ditulis sebagai kontrak deterministik.

| Indikator | Konvensi inti yang dipilih / risiko |
|---|---|
| Vortex (14) | VM+ = abs(H[t]−L[t−1]); VM− = abs(L[t]−H[t−1]); masing-masing dibagi rolling simple sum TR 14 bar. Jangan ganti denominator dengan Wilder ATR; perlu 15 candle untuk 14 transisi. Crossover hanya pemetaan strategi umum. [4] |
| Choppiness (14) | 100·log10(sum(TR14)/(HH14−LL14))/log10(14), tanpa smoothing, offset 0, tanpa clamp. Regime, bukan arah; definisi alternatif memakai true-high/true-low atau smoothing. [5] [6] |
| Chandelier Exit | HH22−3·ATR22 untuk stop Long; LL22+3·ATR22 untuk stop Short. Gunakan Wilder ATR dengan seed eksplisit. Alat trailing exit/filter, bukan entry lengkap. [7] [8] |
| Chande Kroll Stop (10,1,9) | Hitung stop preliminary dari high/low 10 bar ± ATR10, lalu rolling extrema 9 bar. Konvensi ATR/seed dan penamaan garis harus dipin; indikator stop, bukan strategi entry universal. [9] [10] |
| UT Bot (k=1 atau 2, ATR10) | Definisi komunitas: recursive ATR trailing stop dan close crossover. Bekukan sumber close, Wilder/RMA, seed stop, dan multiplier sebagai varian terpisah; hanya bar-close alert. [11] [12] |
| Williams Alligator (13/8/5; plot 8/5/3) | SMMA pada HL2; plot shift hanya tampilan. Sinyal harus memakai garis raw tanpa menggeser nilai masa depan ke waktu kini. Seed dan pre-roll memengaruhi hasil. [13] [14] |
| Schaff Trend Cycle (23/50/10) | MACD EMA23−EMA50, stochastic 10, smoothing stochastic berulang dengan konstanta 0.5 pada varian TA-Lib. Seed dan flat-range policy harus tetap; level 25/75 bukan jaminan reversal. [15] |
| Elder Impulse | Green bila slope EMA13 dan MACD histogram 12/26/9 keduanya naik; red bila keduanya turun; selain itu blue. Equal values neutral. Warna tidak menentukan posisi/exit secara unik. [16] [17] |
| Heikin-Ashi | OHLC sintetis rekursif dari bar raw saat ini dan HA sebelumnya. Seed harus eksplisit; HA bukan harga fill, dan signal hanya setelah candle selesai. [18] [19] |
| Kaufman Efficiency Ratio (10) | abs(C[t]−C[t−10])/sum(abs(C[i]−C[i−1]), 10 perubahan). Directionless pada versi unsigned; perlu 11 closes dan kebijakan flat denominator. Filter, bukan sinyal arah standalone. [20] [21] |

Supertrend, Donchian, Ichimoku, ADX/DMI, Parabolic SAR, dan Aroon sudah ada di katalog BitPulse sebelumnya; perlu pengujian ulang dan didaftarkan sebagai komponen Single/Double/Triple, bukan diduplikasi dengan ID baru.

## Referensi

[1]: https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#schedule "GitHub Actions schedule event"
[2]: https://docs.github.com/billing/managing-billing-for-github-actions/about-billing-for-github-actions "GitHub Actions billing"
[3]: https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching "GitHub Actions dependency caching"
[4]: https://technical.traders.com/traderstips/implementation-files/ninjatrader/contents-0000000964-013-ninjatrader/traders-tips-extracted.html "Botes and Siepman Vortex implementation"
[5]: https://www.tradingview.com/support/solutions/43000501980-choppiness-index-chop/ "TradingView Choppiness Index"
[6]: https://ta-lib.org/functions/chop.html "TA-Lib Choppiness Index"
[7]: https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/chandelier-exit "StockCharts Chandelier Exit"
[8]: https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/average-true-range-atr "StockCharts ATR"
[9]: https://ta-lib.org/functions/cksp.html "TA-Lib Chande Kroll Stop"
[10]: https://www.tradingview.com/support/solutions/43000589105-chande-kroll-stop/ "TradingView Chande Kroll Stop"
[11]: https://docs.quantnomad.com/free-indicators/ut-bot-v2/how-it-works "UT Bot v2 formula"
[12]: https://www.tradingview.com/support/solutions/43000501823-average-true-range-atr/ "TradingView ATR"
[13]: https://www.metatrader5.com/en/terminal/help/indicators/bw_indicators/alligator "MetaTrader Alligator"
[14]: https://www.metatrader5.com/en/terminal/help/indicators/trend_indicators/ma "MetaTrader moving-average definitions"
[15]: https://ta-lib.org/functions/stc.html "TA-Lib Schaff Trend Cycle"
[16]: https://chartschool.stockcharts.com/table-of-contents/chart-analysis/chart-types/elder-impulse-system "StockCharts Elder Impulse System"
[17]: https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/macd-histogram "StockCharts MACD Histogram"
[18]: https://www.tradingview.com/support/solutions/43000619436-understanding-heikin-ashi-charts/ "TradingView Heikin-Ashi"
[19]: https://chartschool.stockcharts.com/table-of-contents/chart-analysis/chart-types/heikin-ashi-candlesticks "StockCharts Heikin-Ashi"
[20]: https://ta-lib.org/functions/er.html "TA-Lib Kaufman Efficiency Ratio"
[21]: https://help.tc2000.com/m/69404/l/749623-kaufman-efficiency-ratio "TC2000 Kaufman Efficiency Ratio"
