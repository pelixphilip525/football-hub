# Coach appointment date-precision proposal (Phase 6.3C.4B)

Status: **read-only audit**. Correction token was **not** activated.

Football-Data.org often supplies `YYYY-MM` contract bounds. Do not coerce those to a calendar day.

Proposed future model (additive, approved migration later):

- `start_date` / `end_date` remain date-null
- `start_precision` / `end_precision` enum: `year | month | day | unknown`
- optional `start_year`, `start_month`, `end_year`, `end_month`

Do not close overlapping open head-coach rows without evidence. Do not treat an open historical career record as the verified current manager.

Required future token: `OWNER_PHASE63C4C_COACH_APPOINTMENT_CORRECTION_TOKEN` (not authorized in 6.3C.4B).
