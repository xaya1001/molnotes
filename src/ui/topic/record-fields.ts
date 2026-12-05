import type { RecordFields } from "../../contracts/records.ts";
import type { TopicExerciseRecords } from "./context.ts";
import type { ExerciseEntry, TopicContent } from "./content.ts";
import {
  choiceQuestions,
  exerciseField,
  matrixField,
  pathField,
} from "./exercise.ts";
import { patentRecordFields } from "./patent-records.ts";
import { problemField, topicProblems } from "./problem.ts";

export function topicRecordOptions(
  content: TopicContent,
  exercises: ExerciseEntry[],
) {
  const quiz = content.quiz ?? [];
  const extras: RecordFields<TopicExerciseRecords> = {
    ...patentRecordFields(content),
    problems: problemField(topicProblems(content)),
    exercises: exerciseField(exercises),
    matrices: matrixField(exercises),
    ...(content.paths ? { path: pathField(content.paths) } : {}),
  };
  return {
    chapterIds: content.chapters.map((chapter) => chapter.id),
    quiz: choiceQuestions(quiz, exercises),
    diagnostic: content.placement ?? quiz,
    extras,
  };
}
