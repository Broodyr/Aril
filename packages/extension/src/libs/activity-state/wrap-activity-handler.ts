import ActivityState from '.';
import { ActivityHandlerType } from './types';
import { Activity } from '@/types/activity';

/** Fork: the lookup failed; `stored` is what this wallet recorded itself. */
export class StoredActivityError extends Error {
  stored: Activity[];
  constructor(cause: any, stored: Activity[]) {
    super(cause?.message ?? String(cause));
    this.stored = stored;
  }
}
const CACHE_TTL = 1000 * 60 * 5; // 5 mins
export default (activityHandler: ActivityHandlerType): ActivityHandlerType => {
  const returnFunction: ActivityHandlerType = async (network, address) => {
    const activityState = new ActivityState();
    const options = {
      address: address,
      network: network.name,
    };
    const [activities, cacheTime] = await Promise.all([
      activityState.getAllActivities(options),
      activityState.getCacheTime(options),
    ]);
    if (cacheTime + CACHE_TTL < new Date().getTime()) {
      let liveActivities: Activity[];
      try {
        liveActivities = await activityHandler(network, address);
      } catch (e: any) {
        // Fork: a failed lookup hid this wallet's own records too, so a stuck
        // send couldn't be reached to Speed up or Cancel. Hand them over with
        // the error (StoredActivityError) for the screen to show both.
        if (activities.length) throw new StoredActivityError(e, activities);
        throw e;
      }
      if (!activities.length) {
        await activityState.addActivities(liveActivities, options);
        await activityState.setCacheTime(options);
        return liveActivities;
      } else {
        await activityState.addActivities(liveActivities, options);
        await activityState.setCacheTime(options);
        return activityState.getAllActivities(options);
      }
    } else {
      return activities;
    }
  };
  return returnFunction;
};
