import {check} from '@augment-vir/assert';
import {
    type AnyObject,
    awaitedForEach,
    getObjectTypedKeys,
    type MaybePromise,
} from '@augment-vir/common';

/**
 * Output from {@link PrismaValueMapper}.
 *
 * @category Internal
 */
export type MappedPrismaValue =
    | {
          /** If present, the value set to this key will replace the original value. */
          replacement: unknown;
      }
    | undefined;

/**
 * A function that takes an existing output from Prisma and maps it to something else. Return
 * `undefined` to skip mapping (preserve the existing value). Otherwise, return `{replacement:
 * <new-value-here>}` (see {@link MappedPrismaValue}.
 *
 * @category Internal
 */
export type PrismaValueMapper = (value: unknown) => MaybePromise<MappedPrismaValue>;

/**
 * Recursively maps values.
 *
 * In the pursuit of performance, this mutates the first argument, `value`, and returns nothing.
 *
 * @category Internal
 */
export async function mapPrismaValues(
    value: unknown,
    mappers: ReadonlyArray<PrismaValueMapper>,
): Promise<void> {
    if (!mappers.length) {
        return;
    }

    const pendingMappers: Promise<void>[] = [];
    try {
        walkValues({
            value,
            mappers,
            pendingMappers,
        });
    } catch (error) {
        /**
         * Async mappers started before the throw would otherwise reject with no handler, which
         * crashes Node.
         */
        await Promise.allSettled(pendingMappers);
        throw error;
    }

    if (pendingMappers.length) {
        await Promise.all(pendingMappers);
    }
}

type ValueParent = Readonly<{
    parentValue: AnyObject;
    childKey: PropertyKey;
}>;

/**
 * Walks synchronously and only collects promises from async mappers. Awaiting every value instead
 * runs one long chain of microtasks, which never yields to the event loop, so a large query result
 * blocks the whole process until it is done.
 */
function walkValues({
    value,
    mappers,
    pendingMappers,
    parent,
}: Readonly<{
    value: unknown;
    mappers: ReadonlyArray<PrismaValueMapper>;
    pendingMappers: Promise<void>[];
    parent?: ValueParent | undefined;
}>) {
    if (check.isArray(value)) {
        value.forEach((innerValue, index) => {
            walkValues({
                value: innerValue,
                mappers,
                pendingMappers,
                parent: {
                    childKey: index,
                    parentValue: value,
                },
            });
        });
    } else if (check.isPlainObject(value)) {
        getObjectTypedKeys(value).forEach((childKey) => {
            walkValues({
                value: value[childKey],
                mappers,
                pendingMappers,
                parent: {
                    parentValue: value,
                    childKey,
                },
            });
        });
    } else if (parent) {
        mappers.some((mapper, mapperIndex) => {
            const output = mapper(value);
            if (check.isPromiseLike(output)) {
                pendingMappers.push(
                    finishAsyncMappers({
                        value,
                        parent,
                        firstOutput: output,
                        remainingMappers: mappers.slice(mapperIndex + 1),
                    }),
                );
                return true;
            }

            applyMappedValue(output, parent);
            return false;
        });
    }
}

function applyMappedValue(output: MappedPrismaValue, parent: ValueParent) {
    if (output) {
        parent.parentValue[parent.childKey] = output.replacement;
    }
}

async function finishAsyncMappers({
    value,
    parent,
    firstOutput,
    remainingMappers,
}: Readonly<{
    value: unknown;
    parent: ValueParent;
    firstOutput: Promise<MappedPrismaValue>;
    remainingMappers: ReadonlyArray<PrismaValueMapper>;
}>) {
    applyMappedValue(await firstOutput, parent);
    await awaitedForEach(remainingMappers, async (mapper) => {
        applyMappedValue(await mapper(value), parent);
    });
}
