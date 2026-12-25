import { useFavoriteMutation, useIsMutatingFavorite } from './favorite-mutation';

import { MutationHookArgs } from '/@/renderer/lib/react-query';

export const useCreateFavorite = (args: MutationHookArgs) => useFavoriteMutation(args, true);
export const useIsMutatingCreateFavorite = () => useIsMutatingFavorite(true);
