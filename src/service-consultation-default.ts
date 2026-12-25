// Public services accept inquiries by default. Course-only services stay private.
export function serviceConsultationOpen(product:{consultationEnabled?:boolean;policy?:{courseId?:number}}){
 return product.policy?.courseId===undefined&&product.consultationEnabled!==false;
}
