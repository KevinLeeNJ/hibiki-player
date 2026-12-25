import { useFavoriteMutation, useIsMutatingFavorite } from './favorite-mutation';

import { MutationHookArgs } from '/@/renderer/lib/react-query';

export const useDeleteFavorite = (args: MutationHookArgs) => useFavoriteMutation(args, false);
export const useIsMutatingDeleteFavorite = () => useIsMutatingFavorite(false);
