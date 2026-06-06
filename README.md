# Pacific Spirits Procurement Prototype

This project is a procurement decision support prototype for Pacific Spirits Co., a fictional regional liquor retail chain.

The app helps a purchasing manager review store inventory, compare approved vendors, generate a ranked vendor recommendation, and draft a purchase order. The recommendation uses historical purchase data and vendor performance metrics such as landed cost, lead time, on-time delivery, fill rate, payment terms, and sourcing priority weights.

## Final Project Purpose

The prototype demonstrates how an AI-supported procurement system can help answer:

> Which vendor should we order this product from?

The system is designed as a human + AI decision support tool. It recommends and explains a vendor ranking, but the purchasing manager still makes the final decision.

## Main Pages

- Inventory: shows product stock levels, reorder status, and products that may need review.
- Vendor Analysis: compares vendors, applies sourcing priority weights, generates a ranked recommendation, and shows score breakdowns.
- Purchase Orders: carries the selected supplier and suggested quantity into a draft purchase order workflow.

## Tech Stack

- React
- TanStack Start / TanStack Router
- TypeScript
- Tailwind CSS
- n8n webhook integration for the vendor recommendation service

## Project Notes

The app uses a simulated historical procurement dataset built for the MIS 432 final project. The dataset includes 6,500 purchase records across 50 products and multiple approved vendors per product.

## Running Locally

Install dependencies, then run the development server:

```bash
npm install
npm run dev
```

If using Bun:

```bash
bun install
bun run dev
```
