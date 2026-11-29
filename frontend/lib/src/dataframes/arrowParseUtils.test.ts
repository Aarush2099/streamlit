/**
 * Copyright (c) Streamlit Inc. (2018-2022) Snowflake Inc. (2022-2026)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Float64, Table, tableToIPC, vectorFromArray } from "apache-arrow"

import {
  parseArrowIpcBytes,
  parseHeaderName,
  parseNonStrictJson,
} from "./arrowParseUtils"

describe("parseHeaderName", () => {
  it("returns a single-level header unchanged", () => {
    expect(parseHeaderName("foo", 1)).toEqual(["foo"])
  })

  it("splits a stringified MultiIndex tuple", () => {
    expect(parseHeaderName("('1','red')", 2)).toEqual(["1", "red"])
  })

  it("stringifies non-string tuple levels", () => {
    expect(parseHeaderName("(1,'red')", 2)).toEqual(["1", "red"])
  })

  it("pads a non-tuple multi-level header", () => {
    expect(parseHeaderName("5", 2)).toEqual(["", "5"])
  })

  it("pads a multi-level header that is not valid JSON", () => {
    expect(parseHeaderName("foo", 2)).toEqual(["", "foo"])
  })
})

describe("parseNonStrictJson", () => {
  it("parses standard JSON unchanged", () => {
    expect(parseNonStrictJson('{"name": "foo", "count": 1}')).toEqual({
      name: "foo",
      count: 1,
    })
  })

  it("replaces bare NaN, Infinity, and -Infinity with null", () => {
    expect(
      parseNonStrictJson('{"name": NaN, "pos": Infinity, "neg": -Infinity}')
    ).toEqual({
      name: null,
      pos: null,
      neg: null,
    })
  })

  it("leaves the same tokens alone when they appear inside strings", () => {
    expect(
      parseNonStrictJson(
        '{"name": "NaN", "note": "Infinity and -Infinity", "text": "NaN is not a number"}'
      )
    ).toEqual({
      name: "NaN",
      note: "Infinity and -Infinity",
      text: "NaN is not a number",
    })
  })

  it("does not treat escaped quotes as ending a string", () => {
    expect(
      parseNonStrictJson('{"name": "say \\"NaN\\"", "value": NaN}')
    ).toEqual({
      name: 'say "NaN"',
      value: null,
    })
  })
})

describe("parseArrowIpcBytes with non-finite pandas metadata", () => {
  const tableWithPandasMetadata = (pandasJson: string): Uint8Array => {
    const table = new Table({ "0": vectorFromArray([1, 2], new Float64()) })
    table.schema.metadata.set("pandas", pandasJson)
    return tableToIPC(table, "stream")
  }

  const schemaWithColumnName = (nameToken: string): string =>
    '{"index_columns":[{"kind":"range","name":null,"start":0,"step":1,"stop":2}],' +
    '"column_indexes":[{"name":null,"field_name":null,"pandas_type":"unicode",' +
    '"numpy_type":"object","metadata":{"encoding":"UTF-8"}}],' +
    `"columns":[{"name":${nameToken},"field_name":"0","pandas_type":"float64",` +
    '"numpy_type":"float64","metadata":null}]}'

  it("loads a table whose pandas column label is NaN (issue #18119)", () => {
    // pyarrow emits a bare NaN token for a NaN column label, which is not
    // valid JSON and used to throw in parsePandasSchema.
    const pandasJson = schemaWithColumnName("NaN")
    expect(() => JSON.parse(pandasJson)).toThrow()

    const parsed = parseArrowIpcBytes(tableWithPandasMetadata(pandasJson))
    expect(parsed.data.numRows).toBe(2)
    expect(parsed.dataColumnTypes).toHaveLength(1)
    expect(parsed.dataColumnTypes[0].pandasType?.field_name).toBe("0")
    expect(parsed.dataColumnTypes[0].pandasType?.name).toBeNull()
  })

  it('keeps a string column label of "NaN"', () => {
    const parsed = parseArrowIpcBytes(
      tableWithPandasMetadata(schemaWithColumnName('"NaN"'))
    )
    expect(parsed.dataColumnTypes[0].pandasType?.name).toBe("NaN")
  })

  it("loads a table whose pandas metadata contains Infinity labels", () => {
    const parsed = parseArrowIpcBytes(
      tableWithPandasMetadata(schemaWithColumnName("Infinity"))
    )
    expect(parsed.data.numRows).toBe(2)
    expect(parsed.dataColumnTypes[0].pandasType?.name).toBeNull()
  })

  it("loads a table whose pandas metadata contains -Infinity labels", () => {
    const parsed = parseArrowIpcBytes(
      tableWithPandasMetadata(schemaWithColumnName("-Infinity"))
    )
    expect(parsed.dataColumnTypes[0].pandasType?.name).toBeNull()
  })
})
