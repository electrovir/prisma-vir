/* eslint-disable @virmator/no-raw-date */

import {assert, check} from '@augment-vir/assert';
import {copyThroughJson} from '@augment-vir/common';
import {describe, it, itCases} from '@augment-vir/test';
import {mapPrismaValues, type MappedPrismaValue, type PrismaValueMapper} from './map-values.js';

function mapToFakeDate(value: unknown): MappedPrismaValue {
    if (!check.instanceOf(value, Date)) {
        return undefined;
    }

    return {
        replacement: 'fake date',
    };
}

describe(mapPrismaValues.name, () => {
    it('ignores if no mappers', async () => {
        const values = [
            'a',
            new Date(),
        ];
        const valuesCopy = copyThroughJson(values);

        await mapPrismaValues(
            [
                'a',
                new Date(),
            ],
            [],
        );

        assert.deepEquals(valuesCopy, copyThroughJson(values));
    });

    async function testMapPrismaValues(
        input: unknown,
        mappers: ReadonlyArray<PrismaValueMapper>,
    ): Promise<unknown> {
        await mapPrismaValues(input, mappers);

        return input;
    }

    itCases(testMapPrismaValues, [
        {
            it: 'maps an array',
            inputs: [
                [
                    'a',
                    new Date(),
                ],
                [
                    mapToFakeDate,
                ],
            ],
            expect: [
                'a',
                'fake date',
            ],
        },
        {
            it: 'maps multiple nested object',
            inputs: [
                {
                    user: {
                        name: 'person',
                        someDate: new Date(),
                    },
                    author: {
                        name: 'up',
                        anotherDate: new Date(),
                    },
                    name: 'george',
                },
                [
                    mapToFakeDate,
                ],
            ],
            expect: {
                user: {
                    name: 'person',
                    someDate: 'fake date',
                },
                author: {
                    name: 'up',
                    anotherDate: 'fake date',
                },
                name: 'george',
            },
        },
        {
            it: 'awaits an async mapper',
            inputs: [
                {
                    name: 'person',
                    someDate: new Date(),
                },
                [
                    async (value) => {
                        return await Promise.resolve(mapToFakeDate(value));
                    },
                ],
            ],
            expect: {
                name: 'person',
                someDate: 'fake date',
            },
        },
        {
            it: 'runs mappers after an async mapper in order',
            inputs: [
                [
                    'a',
                ],
                [
                    async (value) => {
                        return await Promise.resolve({
                            replacement: `${String(value)}-first`,
                        });
                    },
                    (value) => {
                        return {
                            replacement: `${String(value)}-second`,
                        };
                    },
                ],
            ],
            expect: [
                'a-second',
            ],
        },
    ]);

    it('runs mappers before and after an async mapper once each, in order', async () => {
        const calls: string[] = [];

        await mapPrismaValues(
            [
                'a',
            ],
            [
                () => {
                    calls.push('first');
                    return undefined;
                },
                async () => {
                    calls.push('second');
                    return await Promise.resolve(undefined);
                },
                () => {
                    calls.push('third');
                    return undefined;
                },
            ],
        );

        assert.deepEquals(calls, [
            'first',
            'second',
            'third',
        ]);
    });

    it('settles started async mappers when a sync mapper throws', async () => {
        await assert.throws(
            mapPrismaValues(
                [
                    'a',
                    'b',
                ],
                [
                    (value) => {
                        if (value === 'b') {
                            throw new Error('sync failure');
                        }
                        return undefined;
                    },
                    async (value) => {
                        await Promise.resolve();
                        if (value === 'a') {
                            throw new Error('async failure');
                        }
                        return undefined;
                    },
                ],
            ),
            {
                matchMessage: 'sync failure',
            },
        );
    });

    it('applies sync mappers before the returned promise settles', async () => {
        const values: unknown[] = [
            new Date(),
        ];

        const mapping = mapPrismaValues(values, [
            mapToFakeDate,
        ]);

        assert.deepEquals(values, [
            'fake date',
        ]);
        await mapping;
    });
});
