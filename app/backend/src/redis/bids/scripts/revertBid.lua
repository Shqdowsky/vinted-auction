-- Compensating undo of placeBid (CEO decision 2). Only touches the hash while it still shows exactly OUR bid.
-- If anybody bid in between, their values must survive, so we leave everything alone and report 0.
--
-- KEYS[1]  auction hash
-- ARGV[1..3]  what our bid left behind: current_price, leader_id, bid_count
-- ARGV[4..7]  what to restore: current_price, leader_id ('' = none), bid_count, ends_at
--
-- Reply: 1 = restored, 0 = not touched.

local h = redis.call('HMGET', KEYS[1], 'current_price', 'leader_id', 'bid_count')
if tonumber(h[1]) ~= tonumber(ARGV[1]) or h[2] ~= ARGV[2] or tonumber(h[3]) ~= tonumber(ARGV[3]) then
	return 0
end

redis.call('HSET', KEYS[1],
	'current_price', ARGV[4],
	'leader_id', ARGV[5],
	'bid_count', ARGV[6],
	'ends_at', ARGV[7])
return 1
