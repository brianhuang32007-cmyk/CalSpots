/** The address the browser used to reach us, e.g. https://calspots-two.vercel.app */
export const publicOrigin = (req) => `${req.protocol}://${req.get('host')}`;
