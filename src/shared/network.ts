// The networks this machine is on: to keep web fetches out of them, and to tell a request that
// comes from them from one that comes from the internet.
import type { IncomingMessage } from "node:http";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";

/** Ranges that only exist inside a network, or on this machine. */
const PRIVATE = new BlockList();
for (const [network, prefix] of [
	["10.0.0.0", 8],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.168.0.0", 16],
] as const)
	PRIVATE.addSubnet(network, prefix, "ipv4");
PRIVATE.addAddress("::1", "ipv6");
PRIVATE.addSubnet("fc00::", 7, "ipv6");
PRIVATE.addSubnet("fe80::", 10, "ipv6");

const familyOf = (address: string) => (isIP(address) === 4 ? "ipv4" : "ipv6");

/**
 * Whether `address` is on a network of this machine's cards, public addresses included. Read at
 * each call: a provider may change them at any time.
 * `ipv6Prefix`: the narrowest IPv6 network considered. A card set by DHCPv6 only knows its own
 * address (/128), while the devices beside it share its /64.
 */
export function onOwnNetwork(address: string, ipv6Prefix = 128): boolean {
	const own = new BlockList();
	for (const card of Object.values(networkInterfaces()).flat()) {
		// Not the loopback: ::1 widened to ::/64 would hold every IPv4 address (::ffff:0:0/96).
		if (!card?.cidr || card.internal) continue;
		const prefix = Number(card.cidr.split("/")[1]);
		if (card.family === "IPv4") own.addSubnet(card.address, prefix, "ipv4");
		else own.addSubnet(card.address, Math.min(prefix, ipv6Prefix), "ipv6");
	}
	return own.check(address, familyOf(address));
}

/** Headers in which a proxy or a tunnel says who it speaks for. */
const FORWARDED_FOR = [
	"x-forwarded-for",
	"x-real-ip",
	"cf-connecting-ip",
	"true-client-ip",
];

/**
 * Whether a request comes from this machine or its local network. Behind a proxy or a tunnel on
 * this machine, every request seems to: so each address the proxies name must be local too. A
 * client can add false ones, but not remove its own, which its proxy writes.
 */
export function fromLocalNetwork(
	req: Pick<IncomingMessage, "headers" | "socket">,
): boolean {
	// The standard header, which common proxies do not send: not read, so never trusted.
	if (req.headers.forwarded !== undefined) return false;
	const addresses = [
		// "fe80::1%eth0" → "fe80::1"
		(req.socket.remoteAddress ?? "").replace(/%.*/, ""),
		...FORWARDED_FOR.flatMap((name) => req.headers[name] ?? []).flatMap(
			(value) => value.split(",").map((one) => one.trim()),
		),
	];
	return addresses.every(
		(address) =>
			isIP(address) !== 0 &&
			(PRIVATE.check(address, familyOf(address)) || onOwnNetwork(address)),
	);
}
