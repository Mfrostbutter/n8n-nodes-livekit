import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	IHttpRequestOptions,
	INodeProperties,
} from 'n8n-workflow';

import { serverBase } from '../nodes/LiveKit/operations';
import { GRANTS_HEADER, signToken, type TokenClaims } from '../nodes/LiveKit/token';

export class LiveKitApi implements ICredentialType {
	name = 'liveKitApi';

	displayName = 'LiveKit API';

	icon: Icon = { light: 'file:../icons/livekit.svg', dark: 'file:../icons/livekit.dark.svg' };

	documentationUrl = 'https://docs.livekit.io/home/server/managing-rooms/';

	properties: INodeProperties[] = [
		{
			displayName: 'Server URL',
			name: 'serverUrl',
			type: 'string',
			default: '',
			placeholder: 'https://my-project.livekit.cloud',
			required: true,
			description: 'LiveKit Cloud project URL or the API URL of a self-hosted server',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
		},
		{
			displayName: 'API Secret',
			name: 'apiSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
		},
		{
			displayName: 'SIP Trunk Username',
			name: 'sipTrunkUsername',
			type: 'string',
			default: '',
			description:
				'Optional. Digest username for SIP Trunk create with Digest authentication. Inbound: what the caller must present. Outbound: what LiveKit presents to the provider.',
		},
		{
			displayName: 'SIP Trunk Password',
			name: 'sipTrunkPassword',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description: 'Optional. Digest password that goes with the SIP Trunk Username',
		},
	];

	// Signs a short-lived token with the grants the node sent for this request and points it at the server.
	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const headers = { ...(requestOptions.headers ?? {}) };
		const grants = headers[GRANTS_HEADER];
		delete headers[GRANTS_HEADER];
		const claims: TokenClaims =
			typeof grants === 'string' ? JSON.parse(grants) : { video: { roomList: true } };
		const token = signToken(claims, {
			apiKey: String(credentials.apiKey),
			apiSecret: String(credentials.apiSecret),
			ttlSeconds: 60,
		});
		requestOptions.headers = { ...headers, Authorization: `Bearer ${token}` };
		requestOptions.baseURL = serverBase(String(credentials.serverUrl));
		return requestOptions;
	}

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.serverUrl.replace(/^ws/, "http").replace(/\\/+$/, "")}}',
			url: '/twirp/livekit.RoomService/ListRooms',
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			// Non-empty on purpose: n8n drops an empty body and Twirp rejects a missing one.
			body: { names: [] },
			json: true,
		},
	};
}
