import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { properties } from './description';
import {
	accessTokenTtl,
	buildAccessToken,
	buildRequest,
	redact,
	twirpPath,
	withTrunkAuth,
} from './operations';
import { GRANTS_HEADER, signToken } from './token';

// Mints a client access token from the credential's key and secret.
async function mintAccessToken(
	ctx: IExecuteFunctions,
	get: (name: string, fallback?: unknown) => unknown,
): Promise<IDataObject> {
	const credentials = await ctx.getCredentials('liveKitApi');
	const { claims, identity } = buildAccessToken(get);
	const ttlSeconds = accessTokenTtl(get('ttl', 3600));
	const token = signToken(claims, {
		apiKey: String(credentials.apiKey),
		apiSecret: String(credentials.apiSecret),
		ttlSeconds,
		identity,
	});
	return {
		token,
		identity,
		room: claims.video?.room ?? null,
		serverUrl: String(credentials.serverUrl),
		expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
	};
}

export class LiveKit implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'LiveKit',
		name: 'liveKit',
		icon: { light: 'file:../../icons/livekit.svg', dark: 'file:../../icons/livekit.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Manage LiveKit rooms, participants, SIP calls, agent dispatch and access tokens',
		defaults: { name: 'LiveKit' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'liveKitApi', required: true }],
		properties,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			const get = (name: string, fallback?: unknown) => this.getNodeParameter(name, i, fallback);
			try {
				const resource = String(get('resource'));
				const operation = String(get('operation'));

				if (resource === 'accessToken') {
					out.push({ json: await mintAccessToken(this, get), pairedItem: { item: i } });
					continue;
				}

				let request = buildRequest(resource, operation, get);
				if (
					resource === 'sipTrunk' &&
					operation === 'create' &&
					get('trunkAuthentication', 'none') === 'digest'
				) {
					const auth = await this.getCredentials('liveKitApi', i);
					const username = String(auth.sipTrunkUsername ?? '');
					const password = String(auth.sipTrunkPassword ?? '');
					if (!username || !password) {
						throw new NodeOperationError(
							this.getNode(),
							'Digest authentication needs SIP Trunk Username and SIP Trunk Password in the LiveKit API credential',
							{ itemIndex: i },
						);
					}
					request = withTrunkAuth(request, { username, password });
				}
				const claims = { video: request.video ?? {}, ...(request.sip ? { sip: request.sip } : {}) };
				const options: IHttpRequestOptions = {
					method: 'POST',
					url: twirpPath(request.service, request.method),
					headers: { 'Content-Type': 'application/json', [GRANTS_HEADER]: JSON.stringify(claims) },
					// Body goes as a string: n8n drops an empty object body and Twirp rejects a missing one.
					body: JSON.stringify(request.body ?? {}),
					timeout: (Number(get('requestTimeout', 30)) || 30) * 1000,
				};

				let response: IDataObject;
				try {
					const raw = await this.helpers.httpRequestWithAuthentication.call(
						this,
						'liveKitApi',
						options,
					);
					response = redact(typeof raw === 'string' ? JSON.parse(raw || '{}') : raw) as IDataObject;
				} catch (error) {
					throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
				}

				if (request.listKeys) {
					const key = request.listKeys.find((k) => Array.isArray(response?.[k]));
					let rows = (key ? response[key] : []) as IDataObject[];
					if (!get('returnAll', true)) rows = rows.slice(0, Number(get('limit', 50)));
					for (const row of rows) out.push({ json: row, pairedItem: { item: i } });
					continue;
				}

				const json =
					response && typeof response === 'object' && Object.keys(response).length
						? response
						: { success: true };
				out.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw error instanceof NodeApiError
					? error
					: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [out];
	}
}
