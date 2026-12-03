-- Rebuild of a live auction hash during startup reconciliation. EXISTS and HSET run as one step, so a hash that
-- is already there (possibly holding a bid Postgres does not have yet) can never be overwritten.
--
-- KEYS[1]  auction hash, `auction:{id}`
-- ARGV     field, value, field, value, ...
--
-- Reply: 1 = created, 0 = the key already existed.

if redis.call('EXISTS', KEYS[1]) == 1 then
	return 0
end
redis.call('HSET', KEYS[1], unpack(ARGV))
return 1
