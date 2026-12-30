
import { CharacterModels } from './models/CharacterModels';
import { ZombieModels } from './models/ZombieModels';
import { BossModels } from './models/BossModels';
import { CollectibleModels } from './models/CollectibleModels';
import { WeaponModels } from './models/WeaponModels';
import { createWildlifeModel, createPixelModel, createSotisModel, createPanterModel } from './models/WildlifeModels';

export const ModelFactory = {
    ...CharacterModels,
    ...ZombieModels,
    ...BossModels,
    ...CollectibleModels,
    ...WeaponModels,
    createWildlifeModel,
    createPixelModel,
    createSotisModel,
    createPanterModel
};
