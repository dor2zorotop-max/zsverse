-- The internal prepaid acceptance authorization is count-bounded, never a supplier price.
ALTER TABLE live_call_authorizations ADD CONSTRAINT category_call_ceiling CHECK (
 (category='text' AND allowed_calls<=5) OR (category IN ('vision','image') AND allowed_calls<=2)
);
