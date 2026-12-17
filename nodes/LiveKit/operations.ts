import type { SipGrant, TokenClaims, VideoGrant } from './token';

// Reads a node parameter by name, with a fallback.
export type Getter = (name: string, fallback?: unknown) => unknown;

export interface ApiRequest {
	service: 'RoomService' | 'SIP' | 'AgentDispatchService';
	method: string;
	body: Record<string, unknown>;
	video?: VideoGrant;
	sip?: SipGrant;
	// Response key holding the list, for Get Many operations.
	listKeys?: string[];
}

const str = (get: Getter, name: string) => String(get(name, '') ?? '').trim();
const obj = (get: Getter, name: string) => (get(name, {}) ?? {}) as Record<string, unknown>;

// Splits a comma-separated field into trimmed values.
export function list(value: unknown): string[] {
	return String(value ?? '')
		.split(',')
		.map((v) => v.trim())
		.filter(Boolean);
}

// Parses JSON; returns undefined on invalid input.
function parseJson(value: string): unknown {
	try {
		return JSON.parse(value);
	} catch {
		return undefined;
	}
}

// Parses a JSON object field into a string map.
export function stringMap(value: unknown, field: string): Record<string, string> | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	let parsed: unknown = value;
	if (typeof value === 'string') {
		parsed = parseJson(value);
	}
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new Error(`${field} must be a JSON object`);
	}
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(parsed)) {
		const value = String(v);
		if (/[\r\n\0]/.test(k) || /[\r\n\0]/.test(value)) {
			throw new Error(`${field} must not contain line breaks or NUL characters`);
		}
		out[k] = value;
	}
	return Object.keys(out).length ? out : undefined;
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

// Parses a JSON object field of SIP headers; names must be RFC 7230 tokens.
export function headerMap(value: unknown, field: string): Record<string, string> | undefined {
	const out = stringMap(value, field);
	for (const name of Object.keys(out ?? {})) {
		if (!HEADER_NAME.test(name)) throw new Error(`${field}: "${name}" is not a valid header name`);
	}
	return out;
}

// Checks a transfer target is a sip: or tel: URI.
export function transferTarget(value: string): string {
	if (!/^(sip|sips|tel):\S+$/i.test(value)) {
		throw new Error('Transfer To must be a sip:, sips: or tel: URI');
	}
	return value;
}

export const MAX_TOKEN_TTL = 86400;

// Access token lifetime in seconds: a whole number from 1 to MAX_TOKEN_TTL.
export function accessTokenTtl(value: unknown): number {
	const ttl = value === undefined || value === '' ? 3600 : Number(value);
	if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TOKEN_TTL) {
		throw new Error(`Time to Live must be a whole number of seconds from 1 to ${MAX_TOKEN_TTL}`);
	}
	return ttl;
}

const seconds = (value: unknown) => (Number(value) > 0 ? `${Number(value)}s` : undefined);

// Drops undefined and empty-string values.
function compact(body: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(body)) {
		if (v !== undefined && v !== '') out[k] = v;
	}
	return out;
}

function agents(name: unknown, metadata: unknown) {
	const agentName = String(name ?? '').trim();
	if (!agentName) return undefined;
	return [compact({ agent_name: agentName, metadata: metadata as string })];
}

const roomAdmin = (room: string): VideoGrant => ({ roomAdmin: true, room });

type Builder = (get: Getter) => ApiRequest;

// One builder per resource:operation. Field names follow livekit/protocol.
export const builders: Record<string, Builder> = {
	'room:create': (get) => {
		const o = obj(get, 'roomOptions');
		return {
			service: 'RoomService',
			method: 'CreateRoom',
			video: { roomCreate: true },
			body: compact({
				name: str(get, 'roomName'),
				empty_timeout: o.emptyTimeout || undefined,
				departure_timeout: o.departureTimeout || undefined,
				max_participants: o.maxParticipants || undefined,
				metadata: o.metadata,
				agents: agents(o.agentName, o.agentMetadata),
			}),
		};
	},
	'room:getMany': (get) => {
		const names = list(get('roomNames', ''));
		return {
			service: 'RoomService',
			method: 'ListRooms',
			video: { roomList: true },
			body: names.length ? { names } : {},
			listKeys: ['rooms'],
		};
	},
	'room:delete': (get) => ({
		service: 'RoomService',
		method: 'DeleteRoom',
		video: { roomCreate: true },
		body: { room: str(get, 'roomName') },
	}),
	'room:updateMetadata': (get) => {
		const room = str(get, 'roomName');
		return {
			service: 'RoomService',
			method: 'UpdateRoomMetadata',
			video: roomAdmin(room),
			body: { room, metadata: String(get('metadata', '') ?? '') },
		};
	},
	'participant:get': (get) => {
		const room = str(get, 'roomName');
		return {
			service: 'RoomService',
			method: 'GetParticipant',
			video: roomAdmin(room),
			body: { room, identity: str(get, 'identity') },
		};
	},
	'participant:getMany': (get) => {
		const room = str(get, 'roomName');
		return {
			service: 'RoomService',
			method: 'ListParticipants',
			video: roomAdmin(room),
			body: { room },
			listKeys: ['participants'],
		};
	},
	'participant:remove': (get) => {
		const room = str(get, 'roomName');
		return {
			service: 'RoomService',
			method: 'RemoveParticipant',
			video: roomAdmin(room),
			body: { room, identity: str(get, 'identity') },
		};
	},
	'participant:update': (get) => {
		const room = str(get, 'roomName');
		const u = obj(get, 'updateFields');
		return {
			service: 'RoomService',
			method: 'UpdateParticipant',
			video: roomAdmin(room),
			body: compact({
				room,
				identity: str(get, 'identity'),
				name: u.name,
				metadata: u.metadata,
				attributes: stringMap(u.attributes, 'Attributes'),
			}),
		};
	},
	'participant:sendData': (get) => {
		const room = str(get, 'roomName');
		const o = obj(get, 'dataOptions');
		const to = list(o.destinationIdentities);
		return {
			service: 'RoomService',
			method: 'SendData',
			video: roomAdmin(room),
			body: compact({
				room,
				data: Buffer.from(String(get('data', '') ?? ''), 'utf8').toString('base64'),
				kind: o.lossy ? 'LOSSY' : 'RELIABLE',
				topic: o.topic,
				destination_identities: to.length ? to : undefined,
			}),
		};
	},
	'sip:transfer': (get) => {
		const room = str(get, 'roomName');
		const o = obj(get, 'transferOptions');
		return {
			service: 'SIP',
			method: 'TransferSIPParticipant',
			video: roomAdmin(room),
			sip: { call: true },
			body: compact({
				room_name: room,
				participant_identity: str(get, 'identity'),
				transfer_to: transferTarget(str(get, 'transferTo')),
				play_dialtone: o.playDialtone ? true : undefined,
				headers: headerMap(o.headers, 'Headers'),
				ringing_timeout: seconds(o.ringingTimeout),
			}),
		};
	},
	'sip:createParticipant': (get) => {
		const o = obj(get, 'callOptions');
		return {
			service: 'SIP',
			method: 'CreateSIPParticipant',
			sip: { call: true },
			body: compact({
				sip_trunk_id: str(get, 'sipTrunkId'),
				sip_call_to: str(get, 'callTo'),
				room_name: str(get, 'roomName'),
				sip_number: o.fromNumber,
				participant_identity: o.participantIdentity,
				participant_name: o.participantName,
				participant_metadata: o.participantMetadata,
				participant_attributes: stringMap(o.participantAttributes, 'Participant Attributes'),
				dtmf: o.dtmf,
				headers: headerMap(o.headers, 'Headers'),
				ringing_timeout: seconds(o.ringingTimeout),
				max_call_duration: seconds(o.maxCallDuration),
				wait_until_answered: o.waitUntilAnswered ? true : undefined,
				hide_phone_number: o.hidePhoneNumber ? true : undefined,
				krisp_enabled: o.krispEnabled ? true : undefined,
			}),
		};
	},
	'agentDispatch:create': (get) => {
		const room = str(get, 'roomName');
		return {
			service: 'AgentDispatchService',
			method: 'CreateDispatch',
			video: roomAdmin(room),
			body: compact({
				room,
				agent_name: str(get, 'agentName'),
				metadata: String(get('metadata', '') ?? ''),
			}),
		};
	},
	'agentDispatch:getMany': (get) => {
		const room = str(get, 'roomName');
		return {
			service: 'AgentDispatchService',
			method: 'ListDispatch',
			video: roomAdmin(room),
			body: compact({ room, dispatch_id: str(get, 'dispatchId') }),
			listKeys: ['agent_dispatches', 'agentDispatches'],
		};
	},
	'agentDispatch:delete': (get) => {
		const room = str(get, 'roomName');
		return {
			service: 'AgentDispatchService',
			method: 'DeleteDispatch',
			video: roomAdmin(room),
			body: { room, dispatch_id: str(get, 'dispatchId') },
		};
	},
	'sipTrunk:create': (get) => {
		const o = obj(get, 'trunkOptions');
		const media = o.mediaEncryption ? { encryption: o.mediaEncryption } : undefined;
		const numbers = list(get('numbers', ''));
		if (get('trunkType', 'inbound') === 'outbound') {
			return {
				service: 'SIP',
				method: 'CreateSIPOutboundTrunk',
				sip: { admin: true },
				body: {
					trunk: compact({
						name: str(get, 'trunkName'),
						address: str(get, 'address'),
						numbers,
						transport: o.transport,
						metadata: o.metadata,
						headers: headerMap(o.headers, 'Headers'),
						media,
					}),
				},
			};
		}
		const allowedAddresses = list(o.allowedAddresses);
		const allowedNumbers = list(o.allowedNumbers);
		return {
			service: 'SIP',
			method: 'CreateSIPInboundTrunk',
			sip: { admin: true },
			body: {
				trunk: compact({
					name: str(get, 'trunkName'),
					numbers,
					allowed_addresses: allowedAddresses.length ? allowedAddresses : undefined,
					allowed_numbers: allowedNumbers.length ? allowedNumbers : undefined,
					metadata: o.metadata,
					include_headers: o.includeHeaders,
					headers_to_attributes: headerMap(o.headersToAttributes, 'Headers to Attributes'),
					krisp_enabled: o.krispEnabled ? true : undefined,
					media,
				}),
			},
		};
	},
	'sipTrunk:getMany': (get) => {
		const ids = list(get('trunkIds', ''));
		return {
			service: 'SIP',
			method:
				get('trunkType', 'inbound') === 'outbound' ? 'ListSIPOutboundTrunk' : 'ListSIPInboundTrunk',
			sip: { admin: true },
			body: ids.length ? { trunk_ids: ids } : {},
			listKeys: ['items'],
		};
	},
	'sipTrunk:delete': (get) => ({
		service: 'SIP',
		method: 'DeleteSIPTrunk',
		sip: { admin: true },
		body: { sip_trunk_id: str(get, 'sipTrunkId') },
	}),
	'sipDispatchRule:create': (get) => {
		const o = obj(get, 'ruleOptions');
		const type = String(get('ruleType', 'individual'));
		const rule =
			type === 'direct'
				? { dispatch_rule_direct: { room_name: str(get, 'ruleRoomName') } }
				: type === 'callee'
					? { dispatch_rule_callee: compact({ room_prefix: str(get, 'roomPrefix') }) }
					: { dispatch_rule_individual: compact({ room_prefix: str(get, 'roomPrefix') }) };
		const trunkIds = list(o.trunkIds);
		const inboundNumbers = list(o.inboundNumbers);
		const dispatch = agents(o.agentName, o.agentMetadata);
		return {
			service: 'SIP',
			method: 'CreateSIPDispatchRule',
			sip: { admin: true },
			body: {
				dispatch_rule: compact({
					rule,
					name: o.name,
					trunk_ids: trunkIds.length ? trunkIds : undefined,
					inbound_numbers: inboundNumbers.length ? inboundNumbers : undefined,
					hide_phone_number: o.hidePhoneNumber ? true : undefined,
					metadata: o.metadata,
					attributes: stringMap(o.attributes, 'Attributes'),
					krisp_enabled: o.krispEnabled ? true : undefined,
					room_config: dispatch ? { agents: dispatch } : undefined,
				}),
			},
		};
	},
	'sipDispatchRule:getMany': (get) => {
		const ids = list(get('ruleIds', ''));
		return {
			service: 'SIP',
			method: 'ListSIPDispatchRule',
			sip: { admin: true },
			body: ids.length ? { dispatch_rule_ids: ids } : {},
			listKeys: ['items'],
		};
	},
	'sipDispatchRule:delete': (get) => ({
		service: 'SIP',
		method: 'DeleteSIPDispatchRule',
		sip: { admin: true },
		body: { sip_dispatch_rule_id: str(get, 'sipDispatchRuleId') },
	}),
};

export interface TrunkAuth {
	username: string;
	password: string;
}

// Adds digest credentials to a trunk create request.
export function withTrunkAuth(request: ApiRequest, auth: TrunkAuth): ApiRequest {
	const trunk = request.body.trunk as Record<string, unknown> | undefined;
	if (!trunk) throw new Error('Trunk authentication applies to trunk creation only');
	if (!auth.username || !auth.password) throw new Error('Trunk auth credential is incomplete');
	return {
		...request,
		body: {
			...request.body,
			trunk: { ...trunk, auth_username: auth.username, auth_password: auth.password },
		},
	};
}

const SECRET_KEYS = new Set(['auth_password', 'authPassword', 'turn_password', 'turnPassword']);

// Removes trunk and TURN passwords from an API response, at any depth.
export function redact<T>(value: T): T {
	if (Array.isArray(value)) return value.map(redact) as T;
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			if (!SECRET_KEYS.has(k)) out[k] = redact(v);
		}
		return out as T;
	}
	return value;
}

export function buildRequest(resource: string, operation: string, get: Getter): ApiRequest {
	const builder = builders[`${resource}:${operation}`];
	if (!builder) throw new Error(`Unsupported operation: ${resource} ${operation}`);
	return builder(get);
}

// Claims and identity for a participant join token.
export function buildAccessToken(get: Getter): { claims: TokenClaims; identity: string } {
	const identity = str(get, 'identity');
	if (!identity) throw new Error('Identity is required');
	const o = obj(get, 'tokenOptions');
	const room = str(get, 'roomName');
	if (!room) throw new Error('Room Name is required');
	const video: VideoGrant = {
		roomJoin: true,
		canPublish: o.canPublish !== false,
		canSubscribe: o.canSubscribe !== false,
		canPublishData: o.canPublishData !== false,
	};
	video.room = room;
	const claims: TokenClaims = { video };
	if (o.name) claims.name = String(o.name);
	if (o.metadata) claims.metadata = String(o.metadata);
	const attributes = stringMap(o.attributes, 'Attributes');
	if (attributes) claims.attributes = attributes;
	const agentName = String(o.agentName ?? '').trim();
	if (agentName) {
		claims.roomConfig = {
			agents: [compact({ agentName, metadata: o.agentMetadata as string })],
		};
	}
	return { claims, identity };
}

// Base URL of the credential's server. Accepts http(s) and ws(s) URLs without user info, query or fragment.
export function serverBase(serverUrl: string): string {
	const url = URL.canParse(serverUrl.trim()) ? new URL(serverUrl.trim()) : undefined;
	if (!url) throw new Error('Server URL is not a valid URL');
	if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) {
		throw new Error('Server URL must use http, https, ws or wss');
	}
	if (url.username || url.password || url.search || url.hash) {
		throw new Error('Server URL must not contain user info, a query or a fragment');
	}
	const scheme = url.protocol === 'wss:' || url.protocol === 'https:' ? 'https' : 'http';
	return `${scheme}://${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

// Twirp path of a LiveKit server API method.
export function twirpPath(service: string, method: string): string {
	return `/twirp/livekit.${service}/${method}`;
}

// Full Twirp endpoint on the credential's server.
export function twirpUrl(serverUrl: string, service: string, method: string): string {
	return serverBase(serverUrl) + twirpPath(service, method);
}
