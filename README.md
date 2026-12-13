# Nuqta POS — Desktop Point-of-Sale & Restaurant System

![Electron](https://img.shields.io/badge/Electron-Desktop-4B5D46?style=flat)
![React](https://img.shields.io/badge/React-TypeScript-A95135?style=flat)
![SQLite](https://img.shields.io/badge/SQLite-Offline--First-C6A66A?style=flat)

نظام كاشير ونقاط بيع متكامل لسطح المكتب (**Offline-First**) مخصص للمحلات والمطاعم والأنشطة التجارية، مبني باستخدام **Electron + React + TypeScript + SQLite**.

> **Live Portfolio:** [domavgaum-svg.github.io](https://domavgaum-svg.github.io/)

---

## لقطات من الواجهة الحقيقية (Real UI Screenshots)

| شاشة البيع الرئيسية (Main POS) | إدارة صالة المطعم (Restaurant Floor & KOT) |
| :---: | :---: |
| ![Main POS](docs/screenshots/01_main_pos.png) | ![Restaurant Floor](docs/screenshots/02_restaurant_floor.png) |

| معاينة الفاتورة الحرارية (80mm Receipt) | دعم الفاتورة الإلكترونية (ETA e-Invoice) |
| :---: | :---: |
| ![80mm Receipt](docs/screenshots/03_receipt_80mm.png) | ![ETA Invoice](docs/screenshots/05_eta_invoice.png) |

---

## أبرز المميزات
- واجهة كاشير عربية سريعة مع إدارة الأصناف والخصومات والورديات (`Shifts`).
- إدارة صالة المطاعم والطلبات (`Restaurant Floor & KOT`) ودعم الباركود الموزون (`Weighted Barcode`).
- طباعة الفواتير الحرارية بمقاس `80mm` + قفل سريع برمز `PIN`.
- قاعدة بيانات محلية `SQLite` للعمل المستمر بدون إنترنت + دعم هيكل الفاتورة الإلكترونية (`ETA`).
- اختبارات آلية (`Vitest`).

## التشغيل المحلي
```bash
npm install
npm run dev
```
