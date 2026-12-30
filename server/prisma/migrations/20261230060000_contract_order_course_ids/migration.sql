-- LMS P7 contract: drop Order.courseIds (OrderItem is authoritative since P2).
-- Guard: every order that had legacy courseIds must have OrderItem rows.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Order" o
    WHERE cardinality(o."courseIds") > 0
      AND NOT EXISTS (SELECT 1 FROM "OrderItem" i WHERE i."orderId" = o."id")
  ) THEN
    RAISE EXCEPTION 'Order rows with legacy courseIds but no OrderItem rows exist; refusing to drop courseIds';
  END IF;
END $$;
ALTER TABLE "Order" DROP COLUMN "courseIds";
