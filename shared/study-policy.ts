// These rules apply after resolving the current roster and keeping only the
// latest answer per student and question, never the raw number of attempts.
type Sample={recognized:boolean;answered:number;studentCoverage:number};
export function enoughClassAnswers(point:Sample){
 return point.recognized&&point.answered>=3&&point.studentCoverage>=2;
}

export function recommendClassReview(point:Sample&{correct:number}){
 return enoughClassAnswers(point)&&point.correct<point.answered;
}

// Lower bounds in points. Published scores are in [0,100]. PostgreSQL
// stores integer hundredths, while the local workbench stores points.
export const scoreBands=[
 {label:'<60',min:0},{label:'60–<70',min:60},{label:'70–<80',min:70},
 {label:'80–<90',min:80},{label:'90–100',min:90},
] as const;

export function publishedBands(scores:ReadonlyArray<{score:number}>){
 return scoreBands.map(({label,min},i)=>({
  label,count:scores.filter(({score})=>score>=min&&score<(scoreBands[i+1]?.min??101)).length,
 }));
}
