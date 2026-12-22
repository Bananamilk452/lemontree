import * as $runtime from "../runtime/library"

/**
 * @param diaryId
 * @param date
 * @param userId
 */
export const getRelatedMemories: (diaryId: string, date: Date, userId: string) => $runtime.TypedSql<getRelatedMemories.Parameters, getRelatedMemories.Result>

export namespace getRelatedMemories {
  export type Parameters = [diaryId: string, date: Date, userId: string]
  export type Result = {
    memoryId: string
    content: string
    cosine_similarity: number | null
    date: Date
  }
}
