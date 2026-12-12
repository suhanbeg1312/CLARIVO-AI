import { createVercelExpressHandler } from '../../server/vercelHandler.ts';

export const config = {
  maxDuration: 60,
};

export default createVercelExpressHandler('/api/conflicts/detect');
