-- Atomic bid placement (api.md section 3, rules 1-5). Redis runs the whole script without interleaving,
-- so the checks and the update below cannot race with another bid.
--
-- KEYS[1]  auction hash, `auction:{id}`
-- ARGV[1]  userId        ARGV[2] amount (integer cents)        ARGV[3] anti-sniping window in ms
--
-- Reply (a flat array, first item is the verdict):
--   {0, 'missing'}                      no usable hash
--   {0, 'auction_ended'} | {0, 'own_auction'} | {0, 'already_leading'}
--   {0, 'bid_too_low', minAmount}
--   {1, price, leader, count, endsAt, prevPrice, prevLeader, prevCount, prevEndsAt, extended}
--       leader / prevLeader: the user id, or '' when nobody led. extended: 1 or 0.

local h = redis.call('HMGET', KEYS[1], 'status', 'ends_at', 'seller_id', 'leader_id',
	'current_price', 'bid_count', 'start_price', 'min_increment')
local status = h[1]
local endsAt = tonumber(h[2])
local sellerId = tonumber(h[3])
local leaderId = tonumber(h[4]) -- '' (no bids yet) becomes nil
local currentPrice = tonumber(h[5])
local bidCount = tonumber(h[6])
local startPrice = tonumber(h[7])
local minIncrement = tonumber(h[8])

if not status or not endsAt or not sellerId or not currentPrice or not bidCount or not startPrice or not minIncrement then
	return { 0, 'missing' }
end

local userId = tonumber(ARGV[1])
local amount = tonumber(ARGV[2])
local antiSnipingMs = tonumber(ARGV[3])

-- Redis TIME, never the Node clock: with several API processes their clocks would disagree.
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

-- The order below is part of the contract: the first failing rule is the one reported.
if status ~= 'active' or now >= endsAt then
	return { 0, 'auction_ended' }
end
if userId == sellerId then
	return { 0, 'own_auction' }
end
if leaderId ~= nil and userId == leaderId then
	return { 0, 'already_leading' }
end

local minAmount
if bidCount == 0 then
	minAmount = startPrice
else
	minAmount = currentPrice + minIncrement
end
if amount < minAmount then
	return { 0, 'bid_too_low', minAmount }
end

local newEndsAt = endsAt
local extended = 0
if endsAt - now <= antiSnipingMs then
	newEndsAt = endsAt + antiSnipingMs
	extended = 1
end

-- '%.0f' writes whole numbers without an exponent (Lua's default number format would turn big ones into 1.7e+12).
redis.call('HSET', KEYS[1],
	'current_price', string.format('%.0f', amount),
	'leader_id', string.format('%.0f', userId),
	'bid_count', string.format('%.0f', bidCount + 1),
	'ends_at', string.format('%.0f', newEndsAt))

local previousLeader = ''
if leaderId ~= nil then
	previousLeader = leaderId
end
return { 1, amount, userId, bidCount + 1, newEndsAt, currentPrice, previousLeader, bidCount, endsAt, extended }
