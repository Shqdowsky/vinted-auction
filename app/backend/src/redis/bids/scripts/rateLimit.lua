-- Fixed-window counter for bids. INCR and EXPIRE run in one atomic step, so a crash or a second process can
-- never leave a counter without a TTL (a plain INCR followed by EXPIRE from Node could).
--
-- KEYS[1]  ratelimit:bid:{userId}
-- ARGV[1]  window in seconds
--
-- Reply: { count, pttl }  (pttl in milliseconds, what is left of the window)

local count = redis.call('INCR', KEYS[1])
-- count == 1: a new window starts. TTL < 0 (-1 = no expiry): repair a key that lost its TTL.
-- Later hits leave the TTL alone, which is what makes the window fixed rather than sliding.
if count == 1 or redis.call('PTTL', KEYS[1]) < 0 then
	redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return { count, redis.call('PTTL', KEYS[1]) }
