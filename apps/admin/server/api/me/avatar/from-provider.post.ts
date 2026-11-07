/** ADR-0102 §2.7: the agent takes the photo of the account they signed in with, once; the API fetches, checks and keeps it as their own (422 PROVIDER_PICTURE_UNAVAILABLE otherwise). */
export default defineEventHandler((event) => callApi(event, (client, options) => client.profileAvatarFromProvider(options)));
