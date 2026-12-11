import { useEffect, useState } from 'react';
import {
  ApiActivitySchema,
  ApiInboxItemSchema,
  ApiInboxListResponseSchema,
  type ApiActivity,
  type ApiInboxItem,
} from '@reelkeeper/shared';
import { errorMessage } from '../utils/api';

interface UseInboxEventsOptions {
  onSnapshot: (items: ApiInboxItem[]) => void;
  onItem: (item: ApiInboxItem) => void;
  onError: (message: string) => void;
}

export const useInboxEvents = ({
  onSnapshot,
  onItem,
  onError,
}: UseInboxEventsOptions) => {
  const [isConnected, setIsConnected] = useState(false);
  const [activity, setActivity] = useState<ApiActivity>({ operations: [] });

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const events = new EventSource('/api/events');
    events.onopen = () => setIsConnected(true);
    events.onerror = () => {
      setIsConnected(false);
      setActivity({ operations: [] });
    };
    events.addEventListener('activity.updated', (event) => {
      try {
        setActivity(
          ApiActivitySchema.parse(
            JSON.parse((event as MessageEvent<string>).data),
          ),
        );
      } catch (eventError) {
        onError(errorMessage(eventError));
      }
    });
    events.addEventListener('inbox.snapshot', (event) => {
      try {
        const snapshot = ApiInboxListResponseSchema.parse(
          JSON.parse((event as MessageEvent<string>).data),
        );
        onSnapshot(snapshot.items);
        setIsConnected(true);
      } catch (eventError) {
        onError(errorMessage(eventError));
      }
    });
    events.addEventListener('inbox.updated', (event) => {
      try {
        const item = ApiInboxItemSchema.parse(
          JSON.parse((event as MessageEvent<string>).data),
        );
        onItem(item);
        setIsConnected(true);
      } catch (eventError) {
        onError(errorMessage(eventError));
      }
    });
    return () => events.close();
  }, [onSnapshot, onItem, onError]);

  return { activity, isConnected };
};
