# Shared admin accounting (FindVirtualMe)

Module flag: `SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED=true` (off by default).

## Timezone lock

After any period close, `timezoneLocked` is set and remains true even if books are reopened later. `PUT /accounting/settings` then returns `409` `timezone_locked`.

## Order timestamps

`openedAt` and `cancelledAt` are persisted on status transitions (transactional) and backfilled once at startup for legacy rows. Backfill never uses `updatedAt` or process boot time; when no status history exists, both fields default to `createdAt` and `timestampsDerived` is set. Ledger **charge** entries use `openedAt` only; **cancellation** entries use `cancelledAt`.

## Credit notes

Refund credit notes require refund records (not implemented in FVM). Requests with `refundId` return `409` `refunds_not_supported`. Cancellation credit notes require `order.status === cancelled`.

## Period close and ledger

Closing snapshots ledger entries through `closedThrough`. Reads of ledger and summary merge the snapshot (frozen) with live entries after the lock date.